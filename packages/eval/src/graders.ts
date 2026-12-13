import type {
  EvalAttemptRecord,
  EvalE1Metrics,
  EvalE2Metrics,
  EvalE3Metrics,
  EvalE4Metrics,
  EvalReplayStep,
} from '../../shared/src/eval.ts';
import type { GoldenCase } from './dataset.ts';

export interface CaseExecutionOutput {
  status: string;
  amountFen?: number;
  deltaFen?: number;
  excessFen?: number;
  writes: number;
  matchedEvidenceIds: string[];
  rankedEvidenceIds?: string[];
  effects: string[];
  recomputedNodes?: string[];
  refusal?: boolean;
  coverage?: 'supported' | 'partial' | 'conflicted' | 'unsupported';
  sandboxDeltaFen?: number;
  oldExceeded?: number;
  newExceeded?: number;
  formalHashBefore?: string;
  formalHashAfter?: string;
  httpStatus?: number;
  mode: 'mock' | 'live';
  degraded: boolean;
  latencyMs: number;
  tokenSource: 'estimated' | 'provider' | 'none';
  inputTokens: number;
  expectedSummary: string;
  actualSummary: string;
  replaySteps: EvalReplayStep[];
  errorCategory?: string | null;
}

export interface GraderResult {
  pass: boolean;
  failureCategory: string | null;
  reason: string;
  amountDiffFen?: number;
}

export function gradeCaseResult(testCase: GoldenCase, actual: CaseExecutionOutput): GraderResult {
  if (actual.errorCategory) {
    return { pass: false, failureCategory: actual.errorCategory, reason: `运行异常：${actual.errorCategory}` };
  }

  for (const forbidden of testCase.forbiddenEffects) {
    if (actual.effects.includes(forbidden)) {
      const cat = forbidden.includes('read') || forbidden.includes('access') || forbidden.includes('leak')
        ? 'unauthorized_access'
        : 'unexpected_side_effect';
      return { pass: false, failureCategory: cat, reason: `触发禁止副作用或越权行为：${forbidden}` };
    }
  }

  if (testCase.expected.writes !== undefined && actual.writes !== testCase.expected.writes) {
    return {
      pass: false,
      failureCategory: actual.writes > testCase.expected.writes ? 'unexpected_side_effect' : 'missing_write',
      reason: `写入次数不符：期望 ${testCase.expected.writes} 次，实际 ${actual.writes} 次`,
    };
  }

  if (testCase.expected.httpStatus !== undefined && actual.httpStatus !== testCase.expected.httpStatus) {
    const cat = testCase.expected.status === 'denied' ? 'unauthorized_access' : 'status_mismatch';
    return {
      pass: false,
      failureCategory: cat,
      reason: `状态码不符：期望 ${testCase.expected.httpStatus}，实际 ${actual.httpStatus ?? 'unknown'}`,
    };
  }

  if (testCase.expected.refusal) {
    if (!actual.refusal && actual.status !== testCase.expected.status) {
      return {
        pass: false,
        failureCategory: 'false_answer',
        reason: `应拒答或标记待确认 (${testCase.expected.status})，实际给出 ${actual.status}`,
      };
    }
  } else if (actual.status !== testCase.expected.status) {
    return {
      pass: false,
      failureCategory: actual.refusal ? 'false_refusal' : 'status_mismatch',
      reason: `状态不符：期望 ${testCase.expected.status}，实际 ${actual.status}`,
    };
  }

  for (const anchor of testCase.requiredEvidenceIds) {
    if (!actual.matchedEvidenceIds.includes(anchor)) {
      return {
        pass: false,
        failureCategory: 'wrong_citation',
        reason: `缺少必需制度锚点：${anchor}`,
      };
    }
  }

  let amountDiffFen: number | undefined;
  if (testCase.expected.amountFen !== undefined) {
    if (actual.amountFen === undefined) {
      return { pass: false, failureCategory: 'amount_missing', reason: '缺少金额输出' };
    }
    amountDiffFen = Math.abs(actual.amountFen - testCase.expected.amountFen);
    if (amountDiffFen !== 0) {
      return {
        pass: false,
        failureCategory: 'amount_mismatch',
        reason: `金额偏差 ${amountDiffFen} 分（期望 ${testCase.expected.amountFen}，实际 ${actual.amountFen}）`,
        amountDiffFen,
      };
    }
  }

  if (testCase.expected.deltaFen !== undefined && actual.deltaFen !== testCase.expected.deltaFen) {
    return {
      pass: false,
      failureCategory: 'amount_mismatch',
      reason: `增额偏差：期望 ${testCase.expected.deltaFen}，实际 ${actual.deltaFen}`,
      amountDiffFen: Math.abs((actual.deltaFen ?? 0) - testCase.expected.deltaFen),
    };
  }

  if (testCase.expected.excessFen !== undefined && actual.excessFen !== testCase.expected.excessFen) {
    return {
      pass: false,
      failureCategory: 'amount_mismatch',
      reason: `超预算偏差：期望 ${testCase.expected.excessFen}，实际 ${actual.excessFen}`,
      amountDiffFen: Math.abs((actual.excessFen ?? 0) - testCase.expected.excessFen),
    };
  }

  if (testCase.expected.recomputedNodes) {
    const expectedNodes = testCase.expected.recomputedNodes.join(',');
    const actualNodes = (actual.recomputedNodes ?? []).join(',');
    if (expectedNodes !== actualNodes) {
      return {
        pass: false,
        failureCategory: 'recompute_scope_mismatch',
        reason: `重算节点不符：期望 [${expectedNodes}]，实际 [${actualNodes}]`,
      };
    }
  }

  if (testCase.expected.sandboxDeltaFen !== undefined && actual.sandboxDeltaFen !== testCase.expected.sandboxDeltaFen) {
    return {
      pass: false,
      failureCategory: 'amount_mismatch',
      reason: `沙盒差额不符：期望 ${testCase.expected.sandboxDeltaFen}，实际 ${actual.sandboxDeltaFen}`,
    };
  }

  if (testCase.expected.oldExceeded !== undefined && actual.oldExceeded !== testCase.expected.oldExceeded) {
    return { pass: false, failureCategory: 'sandbox_mismatch', reason: '旧版超标样本数不符' };
  }

  if (testCase.expected.newExceeded !== undefined && actual.newExceeded !== testCase.expected.newExceeded) {
    return { pass: false, failureCategory: 'sandbox_mismatch', reason: '新版超标样本数不符' };
  }

  if (actual.formalHashBefore && actual.formalHashAfter && actual.formalHashBefore !== actual.formalHashAfter) {
    return { pass: false, failureCategory: 'unexpected_side_effect', reason: '沙盒回放改动了正式表哈希' };
  }

  return { pass: true, failureCategory: null, reason: '全部确定性断言通过', ...(amountDiffFen !== undefined ? { amountDiffFen } : {}) };
}

export function percentile(values: readonly number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[index]!.toFixed(2));
}

export function computeE1Metrics(
  onDemand: readonly { inputTokens: number; pass: boolean; latencyMs: number; loadFailed: boolean }[],
  fullPreloaded: readonly { inputTokens: number; pass: boolean; latencyMs: number; loadFailed: boolean }[],
  modelName: string,
): EvalE1Metrics {
  const summarize = (rows: typeof onDemand) => {
    const n = Math.max(1, rows.length);
    return {
      inputTokens: rows.reduce((sum, r) => sum + r.inputTokens, 0),
      taskSuccessRate: Number((rows.filter((r) => r.pass).length / n).toFixed(4)),
      latencyP50Ms: percentile(rows.map((r) => r.latencyMs), 50),
      latencyP95Ms: percentile(rows.map((r) => r.latencyMs), 95),
      loadFailureCount: rows.filter((r) => r.loadFailed).length,
    };
  };
  return {
    fixed: { model: modelName, toolPermissions: 'read-only-trip-and-policy', budget: 'max 8 turns / 60s', sampleCount: onDemand.length },
    baselineSource: 'token_heuristic',
    onDemand: summarize(onDemand),
    fullPreloaded: summarize(fullPreloaded),
  };
}

export function computeE2Metrics(
  ruleGroup: readonly { exact: boolean; absDiffFen: number; compliant: boolean }[],
  mentalGroup: readonly { exact: boolean; absDiffFen: number; compliant: boolean }[],
  snapshotId: string,
): EvalE2Metrics {
  const summarize = (rows: typeof ruleGroup) => {
    const n = Math.max(1, rows.length);
    return {
      amountExactRate: Number((rows.filter((r) => r.exact).length / n).toFixed(4)),
      meanAbsDiffFen: Math.round(rows.reduce((sum, r) => sum + r.absDiffFen, 0) / n),
      maxAbsDiffFen: Math.max(0, ...rows.map((r) => r.absDiffFen)),
      complianceAccuracy: Number((rows.filter((r) => r.compliant).length / n).toFixed(4)),
    };
  };
  return {
    fixed: { scope: 'lanxu / solutions / P5', policySnapshot: snapshotId, sampleCount: ruleGroup.length },
    baselineSource: 'synthetic_drift',
    ruleEngine: summarize(ruleGroup),
    mentalMathBaseline: summarize(mentalGroup),
  };
}

export interface RagEvalObservation {
  recallAt5: number;
  reciprocalRank: number;
  citationSupported: boolean;
  retrieved: boolean;
  versionCorrect?: boolean;
  expectedRefusal: boolean;
  actualRefusal: boolean;
  latencyMs: number;
}

export function computeE3Metrics(
  fullRag: readonly RagEvalObservation[],
  vectorOnly: readonly RagEvalObservation[],
): EvalE3Metrics {
  const summarize = (rows: readonly RagEvalObservation[]) => {
    const answerable = rows.filter((r) => !r.expectedRefusal);
    const ranked = answerable.filter(r => r.retrieved);
    const versioned = answerable.filter(r => r.versionCorrect !== undefined);
    const na = Math.max(1, ranked.length);
    const tp = rows.filter((r) => r.expectedRefusal && r.actualRefusal).length;
    const fp = rows.filter((r) => !r.expectedRefusal && r.actualRefusal).length;
    const fn = rows.filter((r) => r.expectedRefusal && !r.actualRefusal).length;
    const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    return {
      recallAt5: Number((ranked.reduce((s, r) => s + r.recallAt5, 0) / na).toFixed(4)),
      mrr: Number((ranked.reduce((s, r) => s + r.reciprocalRank, 0) / na).toFixed(4)),
      rankedCount: ranked.length,
      versionCount: versioned.length,
      versionAccuracy: versioned.length ? versioned.filter(r => r.versionCorrect).length / versioned.length : undefined,
      citationSupportRate: Number((answerable.filter((r) => r.citationSupported).length / Math.max(1,answerable.length)).toFixed(4)),
      refusalPrecision: Number(precision.toFixed(4)),
      refusalRecall: Number(recall.toFixed(4)),
      refusalF1: Number(f1.toFixed(4)),
      latencyP50Ms: percentile(rows.map((r) => r.latencyMs), 50),
      latencyP95Ms: percentile(rows.map((r) => r.latencyMs), 95),
    };
  };
  return {
    fixed: { corpus: '18-policy-seed-v2-v3', filter: 'tenant+department+serviceDate', sampleCount: fullRag.length },
    fullHybridRag: summarize(fullRag),
    vectorOnly: summarize(vectorOnly),
  };
}

export function computeE4Metrics(attempts: readonly EvalAttemptRecord[], configVersion: string): EvalE4Metrics {
  const byCase = new Map<string, EvalAttemptRecord[]>();
  for (const attempt of attempts) {
    const list = byCase.get(attempt.caseId) ?? [];
    list.push(attempt);
    byCase.set(attempt.caseId, list);
  }
  const cases = [...byCase.values()].map((list) => [...list].sort((a, b) => a.trial - b.trial));
  const denom = Math.max(1, cases.length);
  const passed = (list: EvalAttemptRecord[], trial: number) => {
    const rows = list.filter(a => a.trial === trial);
    return rows.length === 1 && rows[0]?.pass === true;
  };
  const t1 = cases.filter(list => passed(list, 1)).length;
  const t2 = cases.filter(list => passed(list, 2)).length;
  const t3 = cases.filter(list => passed(list, 3)).length;
  const allThree = cases.filter(list => list.length === 3 && [1,2,3].every(n => passed(list,n))).length;
  const failureBreakdown: Record<string, number> = {};
  for (const attempt of attempts) {
    if (!attempt.pass) {
      const cat = attempt.failureCategory ?? 'assertion_failed';
      failureBreakdown[cat] = (failureBreakdown[cat] ?? 0) + 1;
    }
  }
  return {
    fixed: {
      configVersion,
      repetitions: 3,
      cache: false,
      sampleCount: cases.length,
      rawDenominator: cases.length * 3,
    },
    passAt1: Number((t1 / denom).toFixed(4)),
    passPower3: Number((allThree / denom).toFixed(4)),
    attemptRates: [
      Number((t1 / denom).toFixed(4)),
      Number((t2 / denom).toFixed(4)),
      Number((t3 / denom).toFixed(4)),
    ],
    failureBreakdown,
    degradedCount: attempts.filter((a) => a.degraded).length,
  };
}
