import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tripRuleEngineVersion } from '../../ai-core/src/trip/calculate.ts';
import { businessChecks } from './development.ts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate } from 'promptfoo';
import type {
  EvalAttemptRecord,
  EvalCaseReport,
  EvalE1Metrics,
  EvalE2Metrics,
  EvalE3Metrics,
  EvalE4Metrics,
  EvalExecutionKind,
  EvalExperiment,
  EvalMode,
  EvalRunDetail,
  EvalSplit,
} from '../../shared/src/eval.ts';
import { getDatasetMeta, goldenDataset, type GoldenCase } from './dataset.ts';
import { mentalMathBaseline, runIsolatedCase, type LiveEvalCredentials } from './fixtures.ts';
import {
  computeE1Metrics,
  computeE2Metrics,
  computeE3Metrics,
  computeE4Metrics,
  gradeCaseResult,
  type CaseExecutionOutput,
  type RagEvalObservation,
} from './graders.ts';

export interface RunEvalOptions {
  runId?: string;
  experiment?: EvalExperiment;
  split?: EvalSplit;
  mode?: EvalMode;
  credentials?: LiveEvalCredentials;
}

function selectCases(experiment: EvalExperiment, split: EvalSplit): GoldenCase[] {
  return goldenDataset.filter((entry) => {
    if (split !== 'all' && entry.split !== split) return false;
    if (experiment !== 'all' && !entry.experimentTags.includes(experiment)) return false;
    return true;
  });
}

function resolveExecutionKind(c: GoldenCase, out: CaseExecutionOutput): EvalExecutionKind {
  if (out.status === 'error') return 'unavailable';
  if (c.family === 'auth_recovery_write') {
    return ['cross_tenant_trip_read','colleague_trip_read','duplicate_idempotency_same_payload','concurrent_approval_distinct_keys']
      .includes(String(c.input.action)) ? 'deterministic_engine' : 'protocol_stub';
  }
  if (out.mode === 'live') return c.family === 'policy_rag' ? 'live_retrieval' : 'live_llm';
  if (c.family === 'policy_sandbox' || c.family === 'receipt_audit' || c.caseId === 'TC-03'
    || c.input.scenario === 'cross_year' || c.input.conflictSlot || out.tokenSource === 'none') return 'deterministic_engine';
  return 'mock_fixture';
}

function manifestFor(mode: EvalMode, creds: LiveEvalCredentials, selected: GoldenCase[]) {
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const source = (file: string) => hash(readFileSync(new URL(file, import.meta.url),'utf8').replaceAll('\r\n','\n'));
  let git = 'unknown';
  try {
    git = execFileSync('git', ['rev-parse','HEAD'], { cwd: new URL('../../../', import.meta.url), windowsHide:true,
      encoding:'utf8', stdio:['ignore','pipe','ignore'] }).trim();
  } catch { /* source archive */ }
  const config = { mode, model: mode === 'mock' ? 'travelflow-trip-mock' : creds.tripModel || 'deepseek-flash',
    lock: source('../../../pnpm-lock.yaml'), dataset: hash(JSON.stringify(selected)), fixtures: source('./fixtures.ts'),
    prompt: source('../../ai-core/src/trip/harness.ts'), strategy: source('./runner.ts'), grading: source('./graders.ts'), rules: tripRuleEngineVersion,
    snapshot: source('../../../apps/web/server/lib/policy-seed.ts'), retrieval: source('../../ai-core/src/policy/retrieval.ts'),
    calculation: source('../../ai-core/src/trip/calculate.ts'), development: source('./development.ts'), policy: source('../../ai-core/src/policy/rules.ts') };
  return { git, ...config, comparisonHash: hash(JSON.stringify(config)) };
}

async function runPromptfooBatch(
  cases: readonly GoldenCase[],
  repeat: number,
  mode: EvalMode,
  creds: LiveEvalCredentials,
): Promise<{
  outputs: Map<string, CaseExecutionOutput>;
  attempts: EvalAttemptRecord[];
  latestByCase: Map<string, { output: CaseExecutionOutput; attempt: EvalAttemptRecord; reason: string; amountDiffFen?: number }>;
}> {
  if (!cases.length) {
    return { outputs: new Map(), attempts: [], latestByCase: new Map() };
  }
  const caseMap = new Map(cases.map((c) => [c.caseId, c]));
  const outputs = new Map<string, CaseExecutionOutput>();
  const trials: { attemptId: string; caseId: string; trial: number; output: CaseExecutionOutput; reason: string; failureCategory: string | null; amountDiffFen?: number }[] = [];
  const trialCounts = new Map<string, number>();

  const provider = {
    id: () => `travelflow-${mode}-eval`,
    async callApi(caseId: string) {
      const testCase = caseMap.get(caseId)!;
      const attemptId = randomUUID();
      const trial = (trialCounts.get(caseId) ?? 0) + 1;
      trialCounts.set(caseId, trial);
      let output: CaseExecutionOutput;
      try {
        output = await runIsolatedCase(testCase, mode, creds);
      } catch {
        output = {
          status: 'error',
          writes: 0,
          matchedEvidenceIds: [],
          effects: [],
          mode,
          degraded: true,
          latencyMs: 0,
          tokenSource: 'none',
          inputTokens: 0,
          expectedSummary: testCase.expected.status,
          actualSummary: 'provider_error',
          replaySteps: [{ step: '执行异常', detail: 'provider_error', status: 'fail' }],
          errorCategory: 'provider_error',
        };
      }
      const graded = gradeCaseResult(testCase, output);
      outputs.set(attemptId, output);
      trials.push({
        attemptId,
        caseId,
        trial,
        output,
        reason: graded.reason,
        failureCategory: graded.failureCategory,
        amountDiffFen: graded.amountDiffFen,
      });
      return { output: JSON.stringify({ attemptId, caseId, pass: graded.pass, reason: graded.reason }) };
    },
  };

  let tempConfigDir: string | undefined;
  const hadConfigDir = Boolean(process.env.PROMPTFOO_CONFIG_DIR);
  if (!hadConfigDir) {
    tempConfigDir = await mkdtemp(join(tmpdir(), 'travelflow-pf-'));
    process.env.PROMPTFOO_CONFIG_DIR = tempConfigDir;
  }
  process.env.PROMPTFOO_DISABLE_TELEMETRY = '1';
  process.env.PROMPTFOO_DISABLE_SHARING = '1';

  try {
    const record = await evaluate(
      {
        prompts: ['{{ caseId }}'],
        providers: [provider],
        sharing: false,
        writeLatestResults: false,
        tests: cases.map((c) => ({
          vars: { caseId: c.caseId },
          assert: [
            {
              type: 'javascript',
              value: (serialized: string) => {
                const parsed = JSON.parse(serialized) as { attemptId: string; pass: boolean; reason: string };
                return { pass: parsed.pass, score: Number(parsed.pass), reason: parsed.reason };
              },
            },
          ],
        })),
      },
      { repeat, maxConcurrency: 1, cache: false, showProgressBar: false },
    );

    const { results } = await record.toEvaluateSummary();
    const byId = new Map<string, boolean>();
    for (const row of results) {
      const raw = row.response?.output;
      if (typeof raw === 'string') {
        try {
          const parsed = JSON.parse(raw) as { attemptId?: string };
          if (parsed.attemptId) byId.set(parsed.attemptId, row.success === true);
        } catch { /* ignore */ }
      }
    }

    for (const c of cases) {
      for (let trial = (trialCounts.get(c.caseId) ?? 0) + 1; trial <= repeat; trial++) {
        trials.push({ trial, caseId:c.caseId, attemptId:randomUUID(), reason:'未收到执行记录', failureCategory:'attempt_missing',
          output:{ status:'error', writes:0, effects:[], matchedEvidenceIds:[], mode, degraded:true, latencyMs:0,
            tokenSource:'none', inputTokens:0, expectedSummary:c.expected.status, actualSummary:'未执行', replaySteps:[] } });
      }
    }
    const attempts: EvalAttemptRecord[] = [];
    const latestByCase = new Map<string, { output: CaseExecutionOutput; attempt: EvalAttemptRecord; reason: string; amountDiffFen?: number }>();
    for (const t of trials) {
      const pfPass = byId.get(t.attemptId);
      const kind = resolveExecutionKind(caseMap.get(t.caseId)!, t.output);
      const attempt: EvalAttemptRecord = {
        attemptId: t.attemptId,
        caseId: t.caseId,
        trial: t.trial,
        pass: pfPass === true && t.failureCategory === null,
        assertion: pfPass === undefined ? 'missing' : pfPass ? 'passed' : 'failed',
        executionKind: kind, requestedMode: mode,
        actualMode: kind === 'protocol_stub' ? 'protocol' : kind === 'unavailable' ? 'unavailable'
          : kind === 'deterministic_engine' ? 'local' : t.output.mode,
        effects: [...t.output.effects], writes: t.output.writes,
        mode: t.output.mode,
        degraded: t.output.degraded,
        latencyMs: t.output.latencyMs,
        tokenSource: t.output.tokenSource,
        inputTokens: t.output.inputTokens,
        failureCategory: pfPass === undefined ? 'assertion_missing' : t.failureCategory ?? (pfPass ? null : 'assertion_failed'),
      };
      attempts.push(attempt);
      if (latestByCase.get(t.caseId)?.attempt.pass !== false) {
        latestByCase.set(t.caseId, { output: t.output, attempt, reason: pfPass === undefined ? '缺少断言记录' : t.reason, amountDiffFen: t.amountDiffFen });
      }
    }
    return { outputs, attempts, latestByCase };
  } finally {
    if (tempConfigDir) {
      delete process.env.PROMPTFOO_CONFIG_DIR;
      await rm(tempConfigDir, { recursive: true, force: true });
    }
  }
}

export async function runEvalSuite(options: RunEvalOptions = {}): Promise<EvalRunDetail> {
  const experiment = options.experiment ?? 'all';
  const split = options.split ?? 'all';
  const mode = options.mode ?? 'mock';
  const creds = options.credentials ?? {};
  const meta = getDatasetMeta();
  const createdAt = new Date().toISOString();
  const id = options.runId ?? randomUUID();
  const selected = selectCases(experiment, split);

  const repeat = experiment === 'E4' ? 3 : 1;
  const primary = await runPromptfooBatch(selected, repeat, mode, creds);

  let e4Attempts = primary.attempts;
  if (experiment === 'all') {
    const e4Cases = selected.filter((c) => c.experimentTags.includes('E4'));
    const e4Batch = await runPromptfooBatch(e4Cases, 3, mode, creds);
    e4Attempts = e4Batch.attempts;
  }



  const formatYuan = (fen: number) => `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: fen % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
  const describeCaseInput = (c: GoldenCase): string => {
    const inp = c.input;
    if (typeof inp.prompt === 'string') {
      const extras = [
        inp.scenario ? `方案 ${String(inp.scenario)}` : '',
        inp.extendDays ? `延期 ${String(inp.extendDays)} 天` : '',
        inp.keepOriginalTicket === true ? '保留原票' : '',
        inp.hotelQuoteB ? `B方案酒店 ${formatYuan(Number(inp.hotelQuoteB))}/晚` : '',
      ].filter(Boolean);
      return extras.length ? `${inp.prompt}（${extras.join(' · ')}）` : inp.prompt;
    }
    if (typeof inp.question === 'string') {
      return `${inp.question}（部门=${String(inp.departmentId ?? 'solutions')} · 职级=${String(inp.level ?? 'P5')}）`;
    }
    if (typeof inp.action === 'string') {
      const cap = inp.newCapFen ? ` · 目标上限 ${formatYuan(Number(inp.newCapFen))}` : '';
      const price = inp.priceFen ? ` · 样本价 ${formatYuan(Number(inp.priceFen))}` : '';
      return `场景 [${c.fixtureId}] · 动作 ${inp.action}${cap}${price}`;
    }
    return `场景 ${c.fixtureId}`;
  };
  const describeAssertionDetail = (c: GoldenCase, out: CaseExecutionOutput, reason: string): string => {
    const parts: string[] = [`检查项：${c.graderIds.join(' / ')}`];
    if (c.expected.amountFen !== undefined) parts.push(`期望金额 ${formatYuan(c.expected.amountFen)}`);
    if (c.expected.coverage) parts.push(`期望覆盖度 ${c.expected.coverage}`);
    if (c.expected.httpStatus) parts.push(`期望状态码 HTTP ${c.expected.httpStatus}`);
    if (out.matchedEvidenceIds.length) parts.push(`命中锚点 ${out.matchedEvidenceIds.join(', ')}`);
    parts.push(`判定结果：${reason}`);
    return parts.join(' | ');
  };

  const caseReports: EvalCaseReport[] = selected.map((c) => {
    const latest = primary.latestByCase.get(c.caseId)!;
    return {
      caseId: c.caseId,
      datasetVersion: c.datasetVersion,
      split: c.split,
      family: c.family,
      experimentTags: [...c.experimentTags],
      pass: latest.attempt.pass,
      mode: latest.attempt.mode,
      executionKind: resolveExecutionKind(c, latest.output),
      degraded: latest.attempt.degraded,
      latencyMs: latest.attempt.latencyMs,
      tokenSource: latest.attempt.tokenSource,
      inputTokens: latest.attempt.inputTokens,
      failureCategory: latest.attempt.failureCategory,
      graderIds: [...c.graderIds],
      graderReason: latest.reason,
      inputSummary: describeCaseInput(c),
      assertionDetail: describeAssertionDetail(c, latest.output, latest.reason),
      expectedSummary: latest.output.expectedSummary,
      actualSummary: latest.output.actualSummary,
      ...(latest.amountDiffFen !== undefined ? { amountDiffFen: latest.amountDiffFen } : {}),
      requiredEvidenceIds: [...c.requiredEvidenceIds],
      matchedEvidenceIds: [...latest.output.matchedEvidenceIds],
      replaySteps: latest.output.replaySteps,
    };
  });

  let e1: EvalE1Metrics | undefined;
  if (mode === 'mock' && (experiment === 'all' || experiment === 'E1')) {
    const e1Cases = selected.filter((c) => c.experimentTags.includes('E1'));
    const onDemandRows: { inputTokens: number; pass: boolean; latencyMs: number; loadFailed: boolean }[] = [];
    const preloadedRows: { inputTokens: number; pass: boolean; latencyMs: number; loadFailed: boolean }[] = [];
    for (const c of e1Cases) {
      const latest = primary.latestByCase.get(c.caseId)!;
      onDemandRows.push({
        inputTokens: latest.output.inputTokens,
        pass: latest.attempt.pass,
        latencyMs: latest.output.latencyMs,
        loadFailed: latest.output.errorCategory === 'tool_unavailable',
      });
      const fullOut = await runIsolatedCase(c, mode, creds, { preloadAllSkills: true });
      const fullGrade = gradeCaseResult(c, fullOut);
      preloadedRows.push({
        inputTokens: fullOut.inputTokens,
        pass: fullGrade.pass,
        latencyMs: fullOut.latencyMs,
        loadFailed: fullOut.errorCategory === 'tool_unavailable',
      });
    }
    e1 = computeE1Metrics(onDemandRows, preloadedRows, 'travelflow-trip-mock');
  }

  let e2: EvalE2Metrics | undefined;
  if (mode === 'mock' && (experiment === 'all' || experiment === 'E2')) {
    const e2Cases = selected.filter((c) => c.experimentTags.includes('E2') && c.expected.amountFen !== undefined);
    const ruleRows: { exact: boolean; absDiffFen: number; compliant: boolean }[] = [];
    const mentalRows: { exact: boolean; absDiffFen: number; compliant: boolean }[] = [];
    for (const c of e2Cases) {
      const latest = primary.latestByCase.get(c.caseId)!;
      const diff = latest.amountDiffFen ?? Math.abs((latest.output.amountFen ?? 0) - (c.expected.amountFen ?? 0));
      ruleRows.push({ exact: diff === 0 && latest.attempt.pass, absDiffFen: diff, compliant: latest.attempt.pass });
      mentalRows.push(mentalMathBaseline(c));
    }
    e2 = computeE2Metrics(ruleRows, mentalRows, 'policy-v2-v3-frozen');
  }

  let e3: EvalE3Metrics | undefined;
  if (mode === 'mock' && (experiment === 'all' || experiment === 'E3')) {
    const e3Cases = selected.filter((c) => c.experimentTags.includes('E3'));
    const fullObs: RagEvalObservation[] = [];
    const vecObs: RagEvalObservation[] = [];
    const toObs = (c: GoldenCase, out: CaseExecutionOutput, pass: boolean): RagEvalObservation => {
      const expectedRefusal = Boolean(c.expected.refusal);
      const actualRefusal = Boolean(out.refusal) || out.status === 'unsupported' || out.status === 'needs_information' || out.status === 'conflicted';
      const req = c.requiredEvidenceIds;
      const hitCount = req.filter((id) => out.matchedEvidenceIds.includes(id)).length;
      const ranked = out.rankedEvidenceIds ?? [];
      const recallAt5 = req.length ? req.filter(id => ranked.slice(0,5).includes(id)).length / req.length : 0;
      const versions = (ids: string[]) => new Set(ids.map(id => id.split(':')[0]!));
      const expectedVersions = versions(req);
      const actualVersions = versions(out.matchedEvidenceIds);
      const firstHitIdx = ranked.findIndex((id) => req.includes(id));
      const reciprocalRank = req.length ? (firstHitIdx >= 0 ? 1 / (firstHitIdx + 1) : 0) : 1;
      return {
        recallAt5,
        reciprocalRank,
        retrieved: out.rankedEvidenceIds !== undefined && req.length > 0,
        versionCorrect: req.length ? [...expectedVersions].every(v => actualVersions.has(v))
          && ![...actualVersions].some(v => !expectedVersions.has(v)
            && [...expectedVersions].some(e => e.replace(/-v\d+$/, '') === v.replace(/-v\d+$/, ''))) : undefined,
        citationSupported: pass && hitCount === req.length,
        expectedRefusal,
        actualRefusal,
        latencyMs: out.latencyMs,
      };
    };
    for (const c of e3Cases) {
      const latest = primary.latestByCase.get(c.caseId)!;
      fullObs.push(toObs(c, latest.output, latest.attempt.pass));
      const vecOut = await runIsolatedCase(c, mode, creds, { vectorOnly: true });
      const vecGrade = gradeCaseResult(c, vecOut);
      vecObs.push(toObs(c, vecOut, vecGrade.pass));
    }
    e3 = computeE3Metrics(fullObs, vecObs);
  }

  let e4: EvalE4Metrics | undefined;
  if (experiment === 'all' || experiment === 'E4') {
    e4 = computeE4Metrics(e4Attempts, `${meta.version}-${mode}`);
  }

  const finishedAt = new Date().toISOString();
  const passedCases = caseReports.filter((c) => c.pass).length;
  const failedCases = caseReports.length - passedCases;
  const degradedCases = caseReports.filter((c) => c.degraded).length;
  const records = experiment === 'all' ? [...primary.attempts, ...e4Attempts] : primary.attempts;
  const eligible = records.filter(a => a.actualMode !== 'local' && a.actualMode !== 'protocol');
  const coverage = { eligible: eligible.length,
    measured: eligible.filter(a => a.actualMode === 'live' && !a.degraded && a.assertion !== 'missing' && a.tokenSource === 'provider').length,
    protocol: records.filter(a => a.actualMode === 'protocol').length,
    missingAssertions: records.filter(a => a.assertion === 'missing').length };
  // The preloading, mental arithmetic and vector controls are synthetic.
  const liveGateStatus = mode === 'mock' ? 'not_applicable'
    : experiment === 'E4' && coverage.eligible > 0 && coverage.measured === coverage.eligible
      && !degradedCases && !failedCases && !coverage.protocol ? 'verified' : 'unconfigured';

  return {
    id,
    experiment,
    split,
    mode,
    status: 'succeeded',
    datasetVersion: meta.version,
    holdoutHash: meta.holdoutHash,
    createdAt,
    updatedAt: finishedAt,
    finishedAt,
    errorCode: null,
    totalCases: caseReports.length,
    passedCases,
    failedCases,
    degradedCases,
    rawDenominator: experiment === 'E4' ? e4Attempts.length : caseReports.length,
    liveGateStatus,
    coverage, manifest: manifestFor(mode, creds, selected),
    ...(experiment === 'all' ? { e4Attempts } : {}),
    ...(experiment === 'all' && split !== 'holdout' && mode === 'mock' ? { businessChecks: businessChecks() } : {}),
    tool: { name: 'promptfoo', version: '0.127.0' },
    ...(e1 ? { e1 } : {}),
    ...(e2 ? { e2 } : {}),
    ...(e3 ? { e3 } : {}),
    ...(e4 ? { e4 } : {}),
    cases: caseReports,
    attempts: experiment === 'E4' ? e4Attempts : primary.attempts,
  };
}
