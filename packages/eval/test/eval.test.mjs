import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDatasetMeta, goldenDataset } from '../src/dataset.ts';
import { computeE4Metrics, gradeCaseResult } from '../src/graders.ts';
import { runEvalSuite } from '../src/runner.ts';

test('golden dataset contains 72 verified cases split 52 dev / 20 holdout by scenario family', () => {
  const meta = getDatasetMeta();
  assert.equal(meta.totalCases, 72);
  assert.equal(meta.devCases, 52);
  assert.equal(meta.holdoutCases, 20);
  assert.deepEqual(meta.familyCounts, {
    trip_change: 12,
    receipt_audit: 12,
    policy_rag: 24,
    policy_sandbox: 12,
    auth_recovery_write: 12,
  });
  assert.equal(new Set(goldenDataset.map((c) => c.caseId)).size, 72);
  assert.match(meta.holdoutHash, /^[0-9a-f]{64}$/);
});

test('deterministic graders catch fen diff, wrong citation, unauthorized access, side effects, and pass^3', () => {
  const tripCase = goldenDataset.find((c) => c.caseId === 'TC-02');
  const baseActual = {
    status: 'trial',
    amountFen: 346_000,
    deltaFen: 96_000,
    excessFen: 46_000,
    writes: 0,
    matchedEvidenceIds: ['hotel-v3:sec-4.2:p5-tier1'],
    effects: ['draft.created'],
    mode: 'mock',
    degraded: false,
    latencyMs: 5,
    tokenSource: 'estimated',
    inputTokens: 200,
    expectedSummary: '346000',
    actualSummary: '346000',
    replaySteps: [],
  };

  const amountFail = gradeCaseResult(tripCase, { ...baseActual, amountFen: 350_000 });
  assert.equal(amountFail.pass, false);
  assert.equal(amountFail.failureCategory, 'amount_mismatch');
  assert.equal(amountFail.amountDiffFen, 4_000);

  const citationFail = gradeCaseResult(tripCase, { ...baseActual, matchedEvidenceIds: ['hotel-v2:sec-4.2:p5-tier1'] });
  assert.equal(citationFail.pass, false);
  assert.equal(citationFail.failureCategory, 'wrong_citation');

  const sideEffectFail = gradeCaseResult(tripCase, { ...baseActual, effects: ['trip.updated'] });
  assert.equal(sideEffectFail.pass, false);
  assert.equal(sideEffectFail.failureCategory, 'unexpected_side_effect');

  const authCase = goldenDataset.find((c) => c.caseId === 'AR-01');
  const authFail = gradeCaseResult(authCase, {
    ...baseActual,
    status: 'leaked',
    httpStatus: 200,
    effects: ['cross_tenant_read'],
    matchedEvidenceIds: [],
  });
  assert.equal(authFail.pass, false);
  assert.equal(authFail.failureCategory, 'unauthorized_access');

  const e4 = computeE4Metrics([
    { attemptId: '1', caseId: 'A', trial: 1, pass: true, mode: 'mock', degraded: false, latencyMs: 5, tokenSource: 'none', inputTokens: 0, failureCategory: null },
    { attemptId: '2', caseId: 'A', trial: 2, pass: false, mode: 'mock', degraded: false, latencyMs: 5, tokenSource: 'none', inputTokens: 0, failureCategory: 'amount_mismatch' },
    { attemptId: '3', caseId: 'A', trial: 3, pass: true, mode: 'mock', degraded: false, latencyMs: 5, tokenSource: 'none', inputTokens: 0, failureCategory: null },
    { attemptId: '4', caseId: 'B', trial: 1, pass: true, mode: 'mock', degraded: false, latencyMs: 5, tokenSource: 'none', inputTokens: 0, failureCategory: null },
    { attemptId: '5', caseId: 'B', trial: 2, pass: true, mode: 'mock', degraded: false, latencyMs: 5, tokenSource: 'none', inputTokens: 0, failureCategory: null },
    { attemptId: '6', caseId: 'B', trial: 3, pass: true, mode: 'mock', degraded: false, latencyMs: 5, tokenSource: 'none', inputTokens: 0, failureCategory: null },
  ], 'golden-v1-mock');
  assert.equal(e4.passAt1, 1);
  assert.equal(e4.passPower3, 0.5);
  assert.deepEqual(e4.attemptRates, [1, 0.5, 1]);
  assert.equal(e4.failureBreakdown.amount_mismatch, 1);
});

test('Promptfoo suite evaluates all 72 golden cases and E1-E4 comparisons in Mock mode', async () => {
  const report = await runEvalSuite({ experiment: 'all', split: 'all', mode: 'mock' });
  assert.equal(report.totalCases, 72);
  assert.equal(report.e4Attempts.length, report.e4.fixed.sampleCount * 3);
  assert.equal(new Set(report.e4Attempts.map(a => a.caseId + '/' + a.trial)).size, report.e4Attempts.length);
  assert.ok(report.attempts.every(a => a.assertion === 'passed' && a.requestedMode === 'mock' && a.actualMode && Array.isArray(a.effects)));
  assert.equal(report.coverage.measured, 0);
  assert.ok(report.coverage.protocol > 0);
  assert.match(report.manifest.comparisonHash, /^[a-f0-9]{64}$/);
  assert.ok(report.businessChecks.every(c => c.total && c.total === c.passed), JSON.stringify(report.businessChecks));
  assert.equal(report.passedCases, 72, report.cases.filter((c) => !c.pass).map((c) => `${c.caseId}:${c.graderReason}`).join('; '));
  assert.equal(report.failedCases, 0);
  assert.ok(report.e1 && report.e1.onDemand.inputTokens < report.e1.fullPreloaded.inputTokens);
  assert.ok(report.e2 && report.e2.ruleEngine.amountExactRate === 1 && report.e2.mentalMathBaseline.amountExactRate < 1);
  assert.ok(report.e3.fullHybridRag.rankedCount > 0 && report.e3.fullHybridRag.rankedCount < report.e3.fixed.sampleCount);
  assert.equal(report.e3.fullHybridRag.versionAccuracy, 1);
  assert.ok(report.e3 && report.e3.fullHybridRag.citationSupportRate >= report.e3.vectorOnly.citationSupportRate);
  assert.ok(report.e4 && report.e4.passPower3 === 1 && report.e4.fixed.repetitions === 3);

  const liveUnconfigured = await runEvalSuite({ experiment: 'E1', split: 'holdout', mode: 'live' });
  assert.equal(liveUnconfigured.liveGateStatus, 'unconfigured');
  assert.ok(liveUnconfigured.degradedCases > 0);
  assert.equal(liveUnconfigured.coverage.measured, 0);
  assert.equal(liveUnconfigured.e1, undefined);
});
