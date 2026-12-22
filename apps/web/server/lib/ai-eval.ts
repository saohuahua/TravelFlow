import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import type {
  EvalDatasetMeta,
  EvalListing,
  EvalRunDetail,
  EvalRunSummary,
  EvalStartInput,
} from '@travelflow/shared/eval';
import { fail } from './demo-http';
import type { Scope } from './demo-identity';
import { transaction } from './sqlite';

export const evalDatasetMeta: EvalDatasetMeta = {
  version: 'golden-v1',
  totalCases: 72,
  devCases: 52,
  holdoutCases: 20,
  holdoutHash: 'ae6b3d39c678644e863006890de5cd4b3be0f96172156650e6704904cbe9fbd6',
  familyCounts: {
    trip_change: 12,
    receipt_audit: 12,
    policy_rag: 24,
    policy_sandbox: 12,
    auth_recovery_write: 12,
  },
};

type EvalRow = {
  tenant_id: string;
  id: string;
  actor_id: string;
  experiment: EvalRunSummary['experiment'];
  split: EvalRunSummary['split'];
  mode: EvalRunSummary['mode'];
  status: EvalRunSummary['status'];
  dataset_version: string;
  holdout_hash: string;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
  error_code: string | null;
  summary_json: string | null;
};

const activeChildren = new Map<string, ChildProcess>();

function rowToSummary(row: EvalRow): EvalRunSummary {
  const detail = row.summary_json ? (JSON.parse(row.summary_json) as EvalRunDetail) : null;
  return {
    id: row.id,
    experiment: row.experiment,
    split: row.split,
    mode: row.mode,
    status: row.status,
    datasetVersion: row.dataset_version,
    holdoutHash: row.holdout_hash,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
    errorCode: row.error_code,
    totalCases: detail?.totalCases ?? 0,
    passedCases: detail?.passedCases ?? 0,
    failedCases: detail?.failedCases ?? 0,
    degradedCases: detail?.degradedCases ?? 0,
    rawDenominator: detail?.rawDenominator ?? 0,
    liveGateStatus: detail?.liveGateStatus ?? (row.mode === 'live' ? 'unconfigured' : 'not_applicable'),
  };
}

function rowToDetail(row: EvalRow): EvalRunDetail {
  const summary = rowToSummary(row);
  if (row.summary_json) {
    return { ...(JSON.parse(row.summary_json) as EvalRunDetail), ...summary };
  }
  return {
    ...summary,
    cases: [],
    attempts: [],
  };
}

export function restoreEvalRuns(db: DatabaseSync) {
  const now = new Date().toISOString();
  db.prepare(`UPDATE demo_eval_runs SET status = 'interrupted', updated_at = ?, error_code = 'SERVER_RESTART'
    WHERE status = 'running'`).run(now);
}

export function stopEvalProcesses() {
  for (const child of activeChildren.values()) {
    try { child.kill(); } catch { /* ignore */ }
  }
  activeChildren.clear();
}

export function listEvalRuns(db: DatabaseSync, scope: Scope): EvalListing {
  const rows = db.prepare(`SELECT * FROM demo_eval_runs WHERE tenant_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30`)
    .all(scope.tenantId) as unknown as EvalRow[];
  const runs = rows.map(rowToSummary);
  const activeRunId = runs.find((r) => r.status === 'running')?.id ?? null;
  const latestRow = rows.find((r) => r.summary_json) ?? rows[0];
  return {
    dataset: evalDatasetMeta,
    activeRunId,
    runs,
    latest: latestRow ? rowToDetail(latestRow) : null,
  };
}

export function readEvalRun(db: DatabaseSync, scope: Scope, id: string): EvalRunDetail {
  const row = db.prepare(`SELECT * FROM demo_eval_runs WHERE tenant_id = ? AND id = ?`)
    .get(scope.tenantId, id) as unknown as EvalRow | undefined;
  if (!row) fail(404, 'EVAL_RUN_NOT_FOUND', '未找到该评测运行记录');
  return rowToDetail(row);
}

export function startEvalRun(
  db: DatabaseSync,
  scope: Scope,
  input: EvalStartInput,
  key: string,
  liveEnv: Record<string, string>,
): { created: boolean; run: EvalRunSummary } {
  const created = transaction(db, () => {
    const requestHash = policyHash(input);
    const existingCmd = db.prepare(`SELECT request_hash, run_id FROM demo_eval_commands
      WHERE tenant_id = ? AND actor_id = ? AND request_key = ?`).get(scope.tenantId, scope.actorId, key);
    if (existingCmd) {
      if (existingCmd.request_hash !== requestHash) fail(409, 'REQUEST_KEY_CONFLICT', '提交标识已用于不同的评测请求');
      const existingRow = db.prepare(`SELECT * FROM demo_eval_runs WHERE tenant_id = ? AND id = ?`)
        .get(scope.tenantId, String(existingCmd.run_id)) as unknown as EvalRow;
      return { created: false, run: rowToSummary(existingRow) };
    }

    const active = db.prepare(`SELECT id FROM demo_eval_runs WHERE tenant_id = ? AND status = 'running' LIMIT 1`)
      .get(scope.tenantId);
    if (active || activeChildren.size > 0) {
      fail(409, 'EVAL_ALREADY_RUNNING', '已有正在执行的评测实验，请等待完成');
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO demo_eval_runs (tenant_id, id, actor_id, experiment, split, mode, status, dataset_version, holdout_hash, created_at, updated_at, finished_at, error_code, summary_json)
      VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, NULL, NULL, NULL)`)
      .run(scope.tenantId, id, scope.actorId, input.experiment, input.split, input.mode,
        evalDatasetMeta.version, evalDatasetMeta.holdoutHash, now, now);
    db.prepare(`INSERT INTO demo_eval_commands VALUES (?, ?, ?, ?, ?)`)
      .run(scope.tenantId, scope.actorId, key, requestHash, id);
    const row = db.prepare(`SELECT * FROM demo_eval_runs WHERE tenant_id = ? AND id = ?`).get(scope.tenantId, id) as unknown as EvalRow;
    return { created: true, run: rowToSummary(row) };
  });

  if (created.created) {
    void executeEvalChild(db, scope, created.run.id, input, liveEnv);
  }
  return created;
}

async function executeEvalChild(
  db: DatabaseSync,
  scope: Scope,
  runId: string,
  input: EvalStartInput,
  liveEnv: Record<string, string>,
) {
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'travelflow-eval-child-'));
    const outputFile = join(directory, 'report.json');
    const scriptPath = resolve('packages', 'eval', 'run.mjs');
    const args = [
      scriptPath,
      '--experiment', input.experiment,
      '--split', input.split,
      '--mode', input.mode,
      '--run-id', runId,
      '--output', outputFile,
    ];
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(process.execPath, args, {
        cwd: directory,
        env: {
          SystemRoot: process.env.SystemRoot ?? '',
          PATH: process.env.PATH ?? '',
          TEMP: directory,
          TMP: directory,
          PROMPTFOO_CONFIG_DIR: directory,
          PROMPTFOO_DISABLE_TELEMETRY: '1',
          PROMPTFOO_DISABLE_SHARING: '1',
          ...(input.mode === 'live' ? liveEnv : {}),
        },
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      activeChildren.set(runId, child);
      child.stderr.resume();
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* ignore */ }
        rejectPromise(new Error('EVAL_TIMEOUT'));
      }, 60_000);
      child.on('error', (err) => {
        clearTimeout(timer);
        rejectPromise(err);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) resolvePromise();
        else rejectPromise(new Error(`EVAL_CHILD_EXIT_${code ?? 'SIGNAL'}`));
      });
    });

    const raw = await readFile(outputFile, 'utf8');
    const detail = JSON.parse(raw) as EvalRunDetail;
    const finishedAt = new Date().toISOString();
    db.prepare(`UPDATE demo_eval_runs SET status = 'succeeded', updated_at = ?, finished_at = ?, error_code = NULL, summary_json = ?
      WHERE tenant_id = ? AND id = ? AND status = 'running'`)
      .run(finishedAt, finishedAt, JSON.stringify({ ...detail, exitCode: 0, status: 'succeeded', finishedAt }), scope.tenantId, runId);
  } catch (error) {
    const finishedAt = new Date().toISOString();
    const errorCode = error instanceof Error && /^(EVAL_TIMEOUT|EVAL_CHILD_EXIT_(?:-?\d+|SIGNAL))$/.test(error.message) ? error.message : 'EVAL_CHILD_FAILED';
    try {
      db.prepare(`UPDATE demo_eval_runs SET status = 'failed', updated_at = ?, finished_at = ?, error_code = ?
        WHERE tenant_id = ? AND id = ? AND status = 'running'`)
        .run(finishedAt, finishedAt, errorCode, scope.tenantId, runId);
    } catch { /* db may be closed during shutdown */ }
  } finally {
    activeChildren.delete(runId);
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}
