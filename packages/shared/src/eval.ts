import { z } from 'zod';

export const evalExperiments = ['all', 'E1', 'E2', 'E3', 'E4'] as const;
export const evalSplits = ['dev', 'holdout', 'all'] as const;
export const evalModes = ['mock', 'live'] as const;
export const evalFamilies = ['trip_change', 'receipt_audit', 'policy_rag', 'policy_sandbox', 'auth_recovery_write'] as const;

export type EvalExperiment = typeof evalExperiments[number];
export type EvalSplit = typeof evalSplits[number];
export type EvalMode = typeof evalModes[number];
export type EvalFamily = typeof evalFamilies[number];
export type EvalExecutionKind = 'live_llm' | 'deterministic_engine' | 'mock_fixture' | 'protocol_stub' | 'live_retrieval' | 'unavailable';
export type EvalBaselineSource = 'synthetic_drift' | 'live_no_tool' | 'token_heuristic';

export const EvalStartSchema = z.strictObject({
  experiment: z.enum(evalExperiments).default('all'),
  split: z.enum(evalSplits).default('all'),
  mode: z.enum(evalModes).default('mock'),
});
export type EvalStartInput = z.infer<typeof EvalStartSchema>;

export interface EvalDatasetMeta {
  version: string;
  totalCases: number;
  devCases: number;
  holdoutCases: number;
  holdoutHash: string;
  familyCounts: Record<EvalFamily, number>;
}

export interface EvalReplayStep {
  step: string;
  detail: string;
  status: 'ok' | 'warn' | 'fail';
}

export interface EvalAttemptRecord {
  requestedMode?: EvalMode;
  actualMode?: EvalMode | 'local' | 'protocol' | 'unavailable';
  assertion?: 'passed' | 'failed' | 'missing';
  effects?: string[];
  writes?: number;
  attemptId: string;
  caseId: string;
  trial: number;
  pass: boolean;
  mode: EvalMode;
  executionKind?: EvalExecutionKind;
  degraded: boolean;
  latencyMs: number;
  tokenSource: 'estimated' | 'provider' | 'none';
  inputTokens: number;
  failureCategory: string | null;
}

export interface EvalCaseReport {
  caseId: string;
  datasetVersion: string;
  split: 'dev' | 'holdout';
  family: EvalFamily;
  experimentTags: ('E1' | 'E2' | 'E3' | 'E4')[];
  pass: boolean;
  mode: EvalMode;
  executionKind?: EvalExecutionKind;
  degraded: boolean;
  latencyMs: number;
  tokenSource: 'estimated' | 'provider' | 'none';
  inputTokens: number;
  failureCategory: string | null;
  graderIds: string[];
  graderReason: string;
  inputSummary?: string;
  assertionDetail?: string;
  expectedSummary: string;
  actualSummary: string;
  amountDiffFen?: number;
  requiredEvidenceIds: string[];
  matchedEvidenceIds: string[];
  replaySteps: EvalReplayStep[];
}

export interface EvalE1Metrics {
  fixed: { model: string; toolPermissions: string; budget: string; sampleCount: number };
  baselineSource?: EvalBaselineSource;
  onDemand: { inputTokens: number; taskSuccessRate: number; latencyP50Ms: number; latencyP95Ms: number; loadFailureCount: number };
  fullPreloaded: { inputTokens: number; taskSuccessRate: number; latencyP50Ms: number; latencyP95Ms: number; loadFailureCount: number };
}

export interface EvalE2Metrics {
  fixed: { scope: string; policySnapshot: string; sampleCount: number };
  baselineSource?: EvalBaselineSource;
  ruleEngine: { amountExactRate: number; meanAbsDiffFen: number; maxAbsDiffFen: number; complianceAccuracy: number };
  mentalMathBaseline: { amountExactRate: number; meanAbsDiffFen: number; maxAbsDiffFen: number; complianceAccuracy: number };
}

export interface EvalE3Metrics {
  fixed: { corpus: string; filter: string; sampleCount: number };
  fullHybridRag: {
    recallAt5: number;
    mrr: number;
    citationSupportRate: number;
    rankedCount?: number;
    versionCount?: number;
    versionAccuracy?: number;
    refusalPrecision: number;
    refusalRecall: number;
    refusalF1: number;
    latencyP50Ms: number;
    latencyP95Ms: number;
  };
  vectorOnly: {
    recallAt5: number;
    mrr: number;
    citationSupportRate: number;
    rankedCount?: number;
    versionCount?: number;
    versionAccuracy?: number;
    refusalPrecision: number;
    refusalRecall: number;
    refusalF1: number;
    latencyP50Ms: number;
    latencyP95Ms: number;
  };
}

export interface EvalE4Metrics {
  fixed: { configVersion: string; repetitions: number; cache: boolean; sampleCount: number; rawDenominator: number };
  passAt1: number;
  passPower3: number;
  attemptRates: [number, number, number];
  failureBreakdown: Record<string, number>;
  degradedCount: number;
}

export interface EvalRunSummary {
  id: string;
  experiment: EvalExperiment;
  split: EvalSplit;
  mode: EvalMode;
  status: 'running' | 'succeeded' | 'failed' | 'interrupted';
  datasetVersion: string;
  holdoutHash: string;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
  errorCode: string | null;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  degradedCases: number;
  rawDenominator: number;
  liveGateStatus: 'not_applicable' | 'verified' | 'unconfigured';
}

export interface EvalRunDetail extends EvalRunSummary {
  tool?: { name: string; version: string };
  e1?: EvalE1Metrics;
  e2?: EvalE2Metrics;
  e3?: EvalE3Metrics;
  e4?: EvalE4Metrics;
  cases: EvalCaseReport[];
  attempts: EvalAttemptRecord[];
  e4Attempts?: EvalAttemptRecord[];
  coverage?: { eligible: number; measured: number; protocol: number; missingAssertions: number };
  businessChecks?: { label: string; passed: number; total: number }[];
  manifest?: Record<string, string>;
  exitCode?: number;
}

export interface EvalListing {
  dataset: EvalDatasetMeta;
  activeRunId: string | null;
  runs: EvalRunSummary[];
  latest: EvalRunDetail | null;
}
