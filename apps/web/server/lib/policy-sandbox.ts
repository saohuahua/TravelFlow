import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import {
  checkSandboxPatch,
  proposeLodgingPatch,
  proposeStructuredLodgingPatch,
  replayPolicy,
  type FrozenStay,
  type SandboxBaseline,
} from '@travelflow/ai-core/policy/sandbox';
import type {
  SandboxConfirm,
  SandboxDataset,
  SandboxDatasetId,
  SandboxDraft,
  SandboxListing,
  SandboxPatch,
  SandboxProposal,
  SandboxResult,
  SandboxRun,
  SandboxRunInput,
  SandboxRunSummary,
  SandboxStructuredPatch,
} from '@travelflow/shared/sandbox';
import type { Scope } from './demo-identity';
import { fail } from './demo-http';
import { policyReadModel } from './policy-store';
import { buildEnterpriseMixStays, enterpriseMixVersion, frozenLodgingStays, lodgingFixtureVersion } from './sandbox-fixture';
import { transaction } from './sqlite';

const defaultDataset: SandboxDataset = {
  version: lodgingFixtureVersion,
  count: frozenLodgingStays.length,
  hash: policyHash(frozenLodgingStays),
  label: '标准 20 条基线',
  source: 'fixture',
};
const replayEngineVersion = 1;
type FrozenDraft = { baseline: SandboxBaseline; samples: readonly FrozenStay[] };

function resolveDataset(db: DatabaseSync, tenantId: string, datasetId?: SandboxDatasetId): {
  meta: SandboxDataset;
  samples: readonly FrozenStay[];
} {
  if (datasetId === enterpriseMixVersion) {
    const samples = buildEnterpriseMixStays(db, tenantId);
    return {
      meta: {
        version: enterpriseMixVersion,
        count: samples.length,
        hash: policyHash(samples),
        label: '库内真实混合样本',
        source: 'database',
      },
      samples,
    };
  }
  return { meta: defaultDataset, samples: frozenLodgingStays };
}

function activeBaseline(db: DatabaseSync, tenantId: string): SandboxBaseline | null {
  const model = policyReadModel(db, { tenantId, departmentId: 'solutions' });
  const version = model.versions.find((entry) => entry.versionId === 'hotel-v3' && entry.departmentId === null);
  const row = db.prepare('SELECT source_hash FROM policy_versions WHERE tenant_id = ? AND version_id = ?').get(tenantId, 'hotel-v3');
  if (!version || !row) return null;
  const rules = model.rules.filter(({ versionId }) => versionId === version.versionId).sort((a, b) => a.id.localeCompare(b.id));
  return { version, rules, sourceHash: String(row.source_hash) };
}

function project(baseline: SandboxBaseline, patch: SandboxPatch, datasetMeta: SandboxDataset): SandboxProposal {
  const validated = checkSandboxPatch(baseline, patch);
  if (!validated) fail(422, 'SANDBOX_PATCH_INVALID', '只能修改 V3 现有的每晚住宿限额，且新限额需与原值不同');
  const baselineHash = policyHash(baseline);
  const { rule, target } = validated;
  return { baselineHash, patch, proposalHash: policyHash({ baselineHash, patch, dataset: datasetMeta }),
    oldCapFen: rule.effect.amountFen, newCapFen: patch.value, basis: { versionId: rule.versionId, anchorId: rule.anchorId },
    target, dataset: datasetMeta, mode: 'mock', baseline: 'V3', candidate: 'V4' };
}

function requireBaseline(db: DatabaseSync, tenantId: string) {
  const baseline = activeBaseline(db, tenantId);
  if (!baseline) fail(404, 'SANDBOX_BASELINE_MISSING', '当前租户没有可用的 V3 基线');
  return baseline;
}

export function sandboxProposal(
  db: DatabaseSync,
  scope: Scope,
  input: string | { instruction?: string; datasetId?: SandboxDatasetId; structuredPatch?: SandboxStructuredPatch },
) {
  const baseline = requireBaseline(db, scope.tenantId);
  const params = typeof input === 'string' ? { instruction: input } : input;
  const resolved = resolveDataset(db, scope.tenantId, params.datasetId);
  const proposal = params.structuredPatch
    ? proposeStructuredLodgingPatch(baseline, params.structuredPatch)
    : proposeLodgingPatch(baseline, params.instruction ?? '');
  if (proposal.status === 'stale') fail(409, 'SANDBOX_BASELINE_CHANGED', '填写的原限额与 V3 基线不一致');
  if (proposal.status !== 'ok') fail(422, 'SANDBOX_INSTRUCTION_INVALID', '请填写有效的城市等级、职级区间与调整后限额');
  return project(baseline, proposal.patch, resolved.meta);
}

export function sandboxList(db: DatabaseSync, scope: Scope): SandboxListing {
  const drafts = db.prepare('SELECT projection_json FROM sandbox_drafts WHERE tenant_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30')
    .all(scope.tenantId).map((row) => JSON.parse(String(row.projection_json)) as SandboxDraft);
  const runs = db.prepare('SELECT projection_json FROM sandbox_runs WHERE tenant_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30')
    .all(scope.tenantId).map((row) => JSON.parse(String(row.projection_json)) as SandboxRunSummary);
  const datasets = [
    defaultDataset,
    resolveDataset(db, scope.tenantId, enterpriseMixVersion).meta,
  ];
  return { dataset: defaultDataset, datasets, baselineAvailable: Boolean(activeBaseline(db, scope.tenantId)), drafts, runs };
}

function readDraft(db: DatabaseSync, scope: Scope, id: string) {
  const row = db.prepare('SELECT projection_json, frozen_json FROM sandbox_drafts WHERE tenant_id = ? AND id = ?').get(scope.tenantId, id);
  if (!row) fail(404, 'SANDBOX_DRAFT_NOT_FOUND', '未找到该沙盒草案');
  return { draft: JSON.parse(String(row.projection_json)) as SandboxDraft, frozen: JSON.parse(String(row.frozen_json)) as FrozenDraft };
}

export function sandboxDraft(db: DatabaseSync, scope: Scope, id: string) {
  return readDraft(db, scope, id).draft;
}

export function sandboxRun(db: DatabaseSync, scope: Scope, id: string): SandboxRun {
  const row = db.prepare('SELECT draft_id, projection_json, result_json FROM sandbox_runs WHERE tenant_id = ? AND id = ?').get(scope.tenantId, id);
  if (!row) fail(404, 'SANDBOX_RUN_NOT_FOUND', '未找到该沙盒回放');
  const run = JSON.parse(String(row.projection_json)) as SandboxRunSummary;
  const result = JSON.parse(String(row.result_json)) as SandboxResult;
  const { draft, frozen } = readDraft(db, scope, String(row.draft_id));
  const samples = new Map(frozen.samples.map(sample => [sample.sampleId, sample]));
  const matches = result.rows.every(entry => {
    const sample = samples.get(entry.sampleId);
    samples.delete(entry.sampleId);
    return sample && sample.actualFen === entry.actualFen && sample.serviceDate === entry.serviceDate
      && sample.level === entry.level && sample.cityTier === entry.cityTier && sample.departmentId === entry.departmentId
      && entry.oldAnchor.versionId === frozen.baseline.version.versionId;
  });
  if (!matches || samples.size || result.rows.length !== frozen.samples.length || result.metrics.samples !== result.rows.length
    || run.id !== id || run.draftId !== draft.id || draft.id !== row.draft_id
    || run.dataset.count !== result.rows.length || policyHash(run.dataset) !== policyHash(draft.dataset)
    || run.dataset.hash !== policyHash(frozen.samples) || draft.baselineHash !== policyHash(frozen.baseline)
    || draft.proposalHash !== policyHash({ baselineHash: draft.baselineHash, patch: draft.patch, dataset: draft.dataset })
    || draft.draftHash !== policyHash({ proposalHash: draft.proposalHash, frozen })
    || run.inputHash !== policyHash({draft:draft.draftHash, engine:replayEngineVersion}) || run.resultHash !== policyHash(result)) {
    fail(409, 'SANDBOX_RESULT_MISMATCH', '冻结样本、规则版本或回放结果不一致，无法比较');
  }
  return { ...run, result };
}

function sandboxWriteOnce<T extends { id: string }>(db: DatabaseSync, scope: Scope, command: 'draft' | 'run', key: string,
  request: SandboxConfirm | SandboxRunInput, read: (id: string) => T, write: () => T) {
  return transaction(db, () => {
    const requestHash = policyHash(request);
    const args = [scope.tenantId, scope.actorId, command, key] as const;
    const receipt = db.prepare(`SELECT request_hash, result_id FROM sandbox_commands
      WHERE tenant_id = ? AND actor_id = ? AND command = ? AND request_key = ?`).get(...args);
    if (receipt) {
      if (receipt.request_hash !== requestHash) fail(409, 'REQUEST_KEY_CONFLICT', '提交标识已用于不同的请求');
      return read(String(receipt.result_id));
    }
    const result = write();
    db.prepare('INSERT INTO sandbox_commands VALUES (?, ?, ?, ?, ?, ?)').run(...args, requestHash, result.id);
    return result;
  });
}

function replay(frozen: FrozenDraft, patch: SandboxPatch, tenantId: string) {
  try {
    return replayPolicy(frozen.baseline, patch, frozen.samples, { tenantId, departmentId: 'solutions' });
  } catch (error) {
    if (error instanceof Error && error.message === 'Sandbox policy has no unambiguous cap') {
      fail(422, 'SANDBOX_RULE_CONFLICT', '样本匹配到冲突规则或缺少住宿限额');
    }
    throw error;
  }
}

export function confirmSandboxDraft(db: DatabaseSync, scope: Scope, body: SandboxConfirm, key: string) {
  return sandboxWriteOnce(db, scope, 'draft', key, body, (id) => sandboxDraft(db, scope, id), () => {
    const baseline = requireBaseline(db, scope.tenantId);
    if (body.baselineHash !== policyHash(baseline)) fail(409, 'SANDBOX_BASELINE_CHANGED', '制度基线已更新，请重新预览');
    const resolved = resolveDataset(db, scope.tenantId, body.datasetId);
    const proposal = project(baseline, body.patch, resolved.meta);
    if (body.proposalHash !== proposal.proposalHash) fail(409, 'SANDBOX_PROPOSAL_CHANGED', '提案已变更，请重新预览');
    const frozen = { baseline, samples: resolved.samples };
    replay(frozen, body.patch, scope.tenantId); // Reject rule conflicts before saving the confirmed candidate.
    const draft: SandboxDraft = { ...proposal, id: randomUUID(), createdAt: new Date().toISOString(),
      draftHash: policyHash({ proposalHash: proposal.proposalHash, frozen }) };
    db.prepare('INSERT INTO sandbox_drafts VALUES (?, ?, ?, ?, ?, ?)')
      .run(scope.tenantId, draft.id, scope.actorId, draft.createdAt, JSON.stringify(draft), JSON.stringify(frozen));
    return draft;
  });
}

export function runSandbox(db: DatabaseSync, scope: Scope, body: SandboxRunInput, key: string) {
  return sandboxWriteOnce(db, scope, 'run', key, body, (id) => sandboxRun(db, scope, id), () => {
    const { draft, frozen } = readDraft(db, scope, body.draftId);
    if (body.expectedDraftHash !== draft.draftHash) fail(409, 'SANDBOX_DRAFT_CHANGED', '草案已变更，请刷新后重试');
    if (draft.draftHash !== policyHash({ proposalHash: draft.proposalHash, frozen })) throw new Error('Invalid frozen sandbox draft');
    const result = replay(frozen, draft.patch, scope.tenantId);
    const run: SandboxRunSummary = { id: randomUUID(), draftId: draft.id, status: 'succeeded', mode: 'replay',
      createdAt: new Date().toISOString(), dataset: draft.dataset,
      inputHash: policyHash({ draft: draft.draftHash, engine: replayEngineVersion }), resultHash: policyHash(result) };
    db.prepare('INSERT INTO sandbox_runs VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(scope.tenantId, run.id, run.draftId, scope.actorId, run.createdAt, JSON.stringify(run), JSON.stringify(result));
    return { ...run, result };
  });
}
