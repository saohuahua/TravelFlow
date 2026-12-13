import { writeFile } from 'node:fs/promises';
import { getDatasetMeta } from './src/dataset.ts';
import { runEvalSuite } from './src/runner.ts';

function argValue(flag, fallback) {
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const experiment = argValue('--experiment', 'all');
const split = argValue('--split', 'all');
const mode = argValue('--mode', 'mock');
const runId = argValue('--run-id', undefined);
const output = argValue('--output', '');

const meta = getDatasetMeta();
const report = await runEvalSuite({
  runId,
  experiment,
  split,
  mode,
  credentials: {
    tripApiKey: process.env.NUXT_TRIP_API_KEY,
    tripModel: process.env.NUXT_TRIP_MODEL,
    tripBaseUrl: process.env.NUXT_TRIP_BASE_URL,
    tripProvider: process.env.NUXT_TRIP_PROVIDER,
    policyApiKey: process.env.NUXT_POLICY_API_KEY,
    policyWorkspace: process.env.NUXT_POLICY_WORKSPACE,
  },
});

if (output) {
  await writeFile(output, JSON.stringify(report), 'utf8');
} else {
  const summary = {
    datasetVersion: meta.version,
    totalCases: report.totalCases,
    devCases: meta.devCases,
    holdoutCases: meta.holdoutCases,
    holdoutHash: meta.holdoutHash,
    experiment: report.experiment,
    split: report.split,
    mode: report.mode,
    passedCases: report.passedCases,
    coverage: report.coverage,
    businessChecks: report.businessChecks,
    failedCases: report.failedCases,
    degradedCases: report.degradedCases,
    liveGateStatus: report.liveGateStatus,
    e1: report.e1,
    e2: report.e2,
    e3: report.e3,
    e4: report.e4,
  };
  console.log(JSON.stringify(summary, null, 2));
}
