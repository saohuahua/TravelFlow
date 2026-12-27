export type PendingCommandKind =
  | 'session.create'
  | 'run.start'
  | 'action.create'
  | 'action.resolve'
  | 'reimbursement.write';

export interface PendingCommandRef {
  kind: PendingCommandKind;
  key: string;
  resourceId: string;
  sessionId?: string;
  branchId?: string;
  previousLatestRunId?: string | null;
  previousHeadId?: string | null;
  previousStatus?: string;
  decision?: 'approve' | 'reject';
  createdAt: string;
  expiresAt: string;
}

const STORAGE_PREFIX = 'travelflow:pending:';
const TTL_MS = 10 * 60 * 1_000;
const MAX_ENTRIES = 24;

// Minimal client-side locator only: never persist prompts, receipts, cookies, or signed payloads.
export function pendingScope(tenantId?: string | null, actorId?: string | null): string | null {
  if (!tenantId || !actorId) return null;
  return `${STORAGE_PREFIX}${tenantId}:${actorId}:`;
}

function entryKey(scope: string, kind: PendingCommandKind, resourceId: string): string {
  return `${scope}${kind}:${resourceId}`;
}

function safeStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try { return window.sessionStorage; } catch { return null; }
}

export function savePendingCommand(
  scope: string | null,
  ref: Omit<PendingCommandRef, 'createdAt' | 'expiresAt'>,
  ttlMs = TTL_MS,
): PendingCommandRef | null {
  if (!scope) return null;
  const now = Date.now();
  const record: PendingCommandRef = {
    ...ref,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlMs).toISOString(),
  };
  const storage = safeStorage();
  if (!storage) return record;
  try {
    const prefixKeys = Object.keys(storage).filter((key) => key.startsWith(scope));
    if (prefixKeys.length >= MAX_ENTRIES) {
      const oldest = prefixKeys
        .map((key) => {
          try { return { key, at: Date.parse(JSON.parse(storage.getItem(key) ?? '{}').createdAt ?? '') || 0 }; }
          catch { return { key, at: 0 }; }
        })
        .sort((a, b) => a.at - b.at)[0];
      if (oldest) storage.removeItem(oldest.key);
    }
    storage.setItem(entryKey(scope, ref.kind, ref.resourceId), JSON.stringify(record));
  } catch { /* Storage unavailable; in-memory state still governs the active tab. */ }
  return record;
}

export function readPendingCommand(
  scope: string | null,
  kind: PendingCommandKind,
  resourceId: string,
): PendingCommandRef | null {
  if (!scope || !resourceId) return null;
  const storage = safeStorage();
  if (!storage) return null;
  const key = entryKey(scope, kind, resourceId);
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingCommandRef>;
    if (
      parsed.kind !== kind ||
      typeof parsed.key !== 'string' ||
      parsed.resourceId !== resourceId ||
      typeof parsed.expiresAt !== 'string'
    ) {
      storage.removeItem(key);
      return null;
    }
    if (Date.parse(parsed.expiresAt) <= Date.now()) {
      storage.removeItem(key);
      return null;
    }
    return parsed as PendingCommandRef;
  } catch {
    try { storage.removeItem(key); } catch { /* ignore */ }
    return null;
  }
}

export function clearPendingCommand(
  scope: string | null,
  kind: PendingCommandKind,
  resourceId: string,
): void {
  if (!scope || !resourceId) return;
  const storage = safeStorage();
  if (!storage) return;
  try { storage.removeItem(entryKey(scope, kind, resourceId)); } catch { /* ignore */ }
}

export function clearAllPendingCommands(scope?: string | null): void {
  const storage = safeStorage();
  if (!storage) return;
  const prefix = scope ?? STORAGE_PREFIX;
  try {
    for (const key of Object.keys(storage)) {
      if (key.startsWith(prefix)) storage.removeItem(key);
    }
  } catch { /* ignore */ }
}
