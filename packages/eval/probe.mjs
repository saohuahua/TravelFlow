import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { evaluate } from 'promptfoo';

const cases = [
  { caseId: 'duplicate-confirmation', amountFen: 380000, writes: 1 },
  { caseId: 'preview-only', amountFen: 346000, writes: 0 },
];
const repetitions = 3;
const trials = [];

const provider = {
  id: () => 'travelflow-mock-fixture',
  async callApi(caseId) {
    const attemptId = randomUUID();
    const trialNumber = trials.filter((attempt) => attempt.caseId === caseId).length + 1;
    const trial = { attemptId, caseId, trial: trialNumber, mode: 'mock', failureCategory: null };
    trials.push(trial);
    try {
      const response = await fetch(`${process.env.TRAVELFLOW_PROBE_ORIGIN}/api/_probe/eval-case`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-travelflow-probe-token': process.env.TRAVELFLOW_PROBE_TOKEN },
        body: JSON.stringify({ caseId }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) trial.failureCategory = 'fixture_http';
      else return { output: { ...await response.json(), attemptId } };
    } catch (error) {
      trial.failureCategory = error.name === 'TimeoutError' ? 'fixture_timeout' : 'fixture_unavailable';
    }
    return { output: { attemptId, failureCategory: trial.failureCategory } };
  },
};

const record = await evaluate({
  prompts: ['{{ caseId }}'],
  providers: [provider],
  sharing: false,
  writeLatestResults: false,
  tests: cases.map(({ caseId, amountFen, writes }) => ({
    vars: { caseId },
    assert: [{
      type: 'javascript',
      value: (serialized) => {
        const output = JSON.parse(serialized);
        const pass = output?.mode === 'mock' && output.amountFen === amountFen
          && output.initialWrites === 0 && output.writes === writes;
        return { pass, score: Number(pass), reason: pass ? 'Amount and writes match' : 'Fixture assertion failed' };
      },
    }],
  })),
}, { repeat: repetitions, maxConcurrency: 1, cache: false, showProgressBar: false });

const { results } = await record.toEvaluateSummary();
const byId = new Map(results.map((result) => [result.response?.output?.attemptId, result]));
const attempts = trials.map((trial) => {
  const result = byId.get(trial.attemptId);
  const pass = result?.success === true;
  return {
    ...trial,
    pass,
    failureCategory: trial.failureCategory ?? (pass ? null : result ? 'assertion' : 'result_missing'),
  };
});

await writeFile('report.json', JSON.stringify({
  mode: 'mock', tool: 'promptfoo', version: '0.127.0', expectedAttempts: cases.length * repetitions,
  providerCalls: trials.length, resultRows: results.length, attempts,
}));
