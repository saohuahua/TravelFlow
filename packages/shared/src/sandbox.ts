import { z } from 'zod';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const sandboxMaxCapFen = 2_000_000;
export const sandboxDatasetIds = ['lodging-replay-v1', 'enterprise-mix-v1'] as const;
export type SandboxDatasetId = typeof sandboxDatasetIds[number];
export const SandboxDatasetIdSchema = z.enum(sandboxDatasetIds);
export const SandboxStructuredPatchSchema = z.strictObject({
  cityTier: z.union([z.literal(1), z.literal(2)]),
  levels: z.array(z.string().trim().min(1).max(16)).min(1).max(4),
  newCapFen: z.int().min(1).max(sandboxMaxCapFen),
});
export const SandboxInstructionSchema = z.strictObject({
  instruction: z.string().trim().min(1).max(160).optional(),
  datasetId: SandboxDatasetIdSchema.optional(),
  structuredPatch: SandboxStructuredPatchSchema.optional(),
}).refine((value) => Boolean(value.instruction || value.structuredPatch), {
  message: '请填写调整说明或选择结构化规则参数',
});
export const SandboxPatchSchema = z.strictObject({
  op: z.literal('replace'),
  path: z.string().regex(/^\/rules\/[a-z0-9][a-z0-9:-]{0,95}\/effect\/amountFen$/),
  value: z.int().min(1).max(sandboxMaxCapFen),
});
export const SandboxConfirmSchema = z.strictObject({
  proposalHash: hash,
  baselineHash: hash,
  patch: SandboxPatchSchema,
  datasetId: SandboxDatasetIdSchema.optional(),
});
export const SandboxRunSchema = z.strictObject({ draftId: z.string().min(1).max(160), expectedDraftHash: hash });

export type SandboxStructuredPatch = z.infer<typeof SandboxStructuredPatchSchema>;
export type SandboxPatch = z.infer<typeof SandboxPatchSchema>;
export type SandboxConfirm = z.infer<typeof SandboxConfirmSchema>;
export type SandboxRunInput = z.infer<typeof SandboxRunSchema>;
export type SandboxDataset = { version: string; count: number; hash: string; label?: string; source?: 'fixture' | 'database' };
export type SandboxAnchor = { versionId: string; anchorId: string };
export type SandboxProposal = {
  proposalHash: string; baselineHash: string; patch: SandboxPatch; baseline: 'V3'; candidate: 'V4'; mode: 'mock';
  oldCapFen: number; newCapFen: number; basis: SandboxAnchor;
  target: { levels: string[]; tier: number; ruleId: string }; dataset: SandboxDataset;
};
export type SandboxDraft = SandboxProposal & { id: string; draftHash: string; createdAt: string };
export type SandboxDiff = {
  sampleId: string; serviceDate: string; level: string; actualFen: number;
  oldCapFen: number; newCapFen: number; oldPayableFen: number; newPayableFen: number;
  oldExceeded: boolean; newExceeded: boolean; deltaFen: number; oldAnchor: SandboxAnchor; newAnchor: SandboxAnchor;
  cityTier?: number; cityName?: string; departmentId?: string; note?: string;
};
export type SandboxResult = {
  metrics: { samples: number; newlyExceeded: number; oldExceeded: number; newExceeded: number; oldRate: number; newRate: number;
    oldTotalFen: number; newTotalFen: number; deltaFen: number; modelCalls: 0 };
  rows: SandboxDiff[];
};
export type SandboxRunSummary = {
  id: string; draftId: string; mode: 'replay'; status: 'succeeded'; inputHash: string; resultHash: string;
  createdAt: string; dataset: SandboxDataset;
};
export type SandboxRun = SandboxRunSummary & { result: SandboxResult };
export type SandboxListing = {
  dataset: SandboxDataset;
  datasets?: SandboxDataset[];
  baselineAvailable: boolean;
  drafts: SandboxDraft[];
  runs: SandboxRunSummary[];
};
