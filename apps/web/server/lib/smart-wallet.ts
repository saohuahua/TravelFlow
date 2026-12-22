import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { parsePaymentBillText } from '@travelflow/ai-core/receipt/native-invoice';
import type { DemoTrip } from '@travelflow/shared/protocol';
import type { InvoiceSourceKind, SmartWalletItem } from '@travelflow/shared/receipt';
import { fail } from './demo-http';
import type { Scope } from './demo-identity';
import { tripDetail } from './demo-repository';
import { addReceiptAttachments, extractReceiptBuffer, type ReceiptOptions, type Upload } from './receipt-files';
import { importPaymentBills } from './receipt-ledger';
import { assertEvidenceEditable } from './reimbursement-scope';

const now = () => new Date().toISOString();

interface WalletRow {
  id: string;
  item_kind: SmartWalletItem['itemKind'];
  name: string;
  mime: string;
  size_bytes: number;
  content_hash: string;
  source_kind: InvoiceSourceKind;
  status: SmartWalletItem['status'];
  detected_json: string;
  warnings_json: string;
  recommended_trip_id: string | null;
  recommended_confidence: number | null;
  assigned_trip_id: string | null;
  assigned_attachment_id: string | null;
  storage_ref: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

function projectWallet(row: WalletRow): SmartWalletItem {
  return {
    id: row.id,
    itemKind: row.item_kind,
    name: row.name,
    mime: row.mime,
    sizeBytes: row.size_bytes,
    sourceKind: row.source_kind,
    status: row.status,
    detected: JSON.parse(row.detected_json) as Record<string, unknown>,
    warnings: JSON.parse(row.warnings_json) as string[],
    recommendedTripId: row.recommended_trip_id,
    recommendedConfidence: row.recommended_confidence,
    assignedTripId: row.assigned_trip_id,
    assignedAttachmentId: row.assigned_attachment_id,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function recommendTrip(db: DatabaseSync, scope: Scope, serviceDate?: string, text = ''): { tripId: string | null; confidence: number | null } {
  const trips = db.prepare(`SELECT id, title, from_city AS fromCity, to_city AS toCity, start_date AS startDate, end_date AS endDate
    FROM demo_trips WHERE tenant_id = ? AND actor_id = ? ORDER BY start_date DESC LIMIT 20`).all(scope.tenantId, scope.actorId) as unknown as DemoTrip[];
  if (!trips.length) return { tripId: null, confidence: null };
  let best: { tripId: string; score: number } | null = null;
  for (const trip of trips) {
    let score = 0;
    if (serviceDate && serviceDate >= trip.startDate && serviceDate <= trip.endDate) score += 0.55;
    if (text && (text.includes(trip.toCity) || text.includes(trip.title))) score += 0.35;
    if (serviceDate && score === 0) {
      const startMs = Date.parse(`${trip.startDate}T00:00:00Z`);
      const svcMs = Date.parse(`${serviceDate}T00:00:00Z`);
      if (Math.abs(svcMs - startMs) <= 3 * 86_400_000) score += 0.25;
    }
    if (score > 0 && (!best || score > best.score)) best = { tripId: trip.id, score: Math.min(0.98, score) };
  }
  return best ? { tripId: best.tripId, confidence: best.score } : { tripId: trips[0]!.id, confidence: 0.3 };
}

export function listSmartWalletItems(db: DatabaseSync, scope: Scope, status?: SmartWalletItem['status']): SmartWalletItem[] {
  const rows = status
    ? db.prepare(`SELECT * FROM demo_smart_wallet_items WHERE tenant_id = ? AND actor_id = ? AND status = ? ORDER BY updated_at DESC LIMIT 80`)
      .all(scope.tenantId, scope.actorId, status)
    : db.prepare(`SELECT * FROM demo_smart_wallet_items WHERE tenant_id = ? AND actor_id = ? AND status <> 'dismissed' ORDER BY updated_at DESC LIMIT 80`)
      .all(scope.tenantId, scope.actorId);
  return (rows as unknown as WalletRow[]).map(projectWallet);
}

export async function intakeWalletFiles(db: DatabaseSync, scope: Scope, options: ReceiptOptions, files: Upload[]): Promise<SmartWalletItem[]> {
  const walletDir = join(options.directory, '_wallet');
  await mkdir(walletDir, { recursive: true });
  const root = await realpath(walletDir);
  const created: SmartWalletItem[] = [];
  for (const file of files) {
    const existing = db.prepare(`SELECT * FROM demo_smart_wallet_items WHERE tenant_id = ? AND actor_id = ? AND content_hash = ? AND status = 'unassigned'`)
      .get(scope.tenantId, scope.actorId, file.hash) as unknown as WalletRow | undefined;
    if (existing) {
      created.push(projectWallet(existing));
      continue;
    }
    const id = randomUUID();
    await writeFile(join(root, id), file.bytes, { flag: 'wx', mode: 0o600 });
    const extraction = await extractReceiptBuffer(options, file.mime, file.bytes, file.name, () => {});
    const itemKind: SmartWalletItem['itemKind'] = file.mime === 'application/xml' || file.mime === 'text/xml' ? 'xml'
      : file.mime === 'application/ofd' ? 'ofd'
        : file.mime === 'application/pdf' ? 'pdf'
          : file.mime.startsWith('image/') ? 'image' : 'receipt_file';
    const sourceKind: InvoiceSourceKind = extraction.source.sourceKind ?? 'text';
    const warnings: string[] = [];
    if (extraction.fact?.subtype === 'aggregated_taxi') warnings.push('INCOMPLETE_PAIR');
    if (extraction.fact?.isRedOffset || extraction.fact?.isVoided) warnings.push('red_offset_replaced');
    if (extraction.status === 'needs_review') warnings.push('needs_review');
    const rec = recommendTrip(db, scope, extraction.fact?.serviceDate, `${file.name} ${extraction.fact?.route ?? ''}`);
    const at = now();
    const detected = {
      kind: extraction.fact?.kind ?? 'unknown',
      subtype: extraction.fact?.subtype ?? 'standard',
      serviceDate: extraction.fact?.serviceDate ?? null,
      amountFen: extraction.fact?.amountFen ?? null,
      documentRef: extraction.fact?.documentRef ?? null,
      route: extraction.fact?.route ?? null,
      sourceKind,
      status: extraction.status,
      storageMime: file.storageMime,
    };
    db.prepare(`INSERT INTO demo_smart_wallet_items (
        id, tenant_id, actor_id, item_kind, name, mime, size_bytes, content_hash, source_kind, status,
        detected_json, warnings_json, recommended_trip_id, recommended_confidence, storage_ref, version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unassigned', ?, ?, ?, ?, ?, 1, ?, ?)`)
      .run(id, scope.tenantId, scope.actorId, itemKind, file.name, file.mime, file.bytes.length, file.hash, sourceKind,
        JSON.stringify(detected), JSON.stringify(warnings), rec.tripId, rec.confidence, id, at, at);
    const row = db.prepare('SELECT * FROM demo_smart_wallet_items WHERE id = ?').get(id) as unknown as WalletRow;
    created.push(projectWallet(row));
  }
  return created;
}

export function intakeWalletText(db: DatabaseSync, scope: Scope, text: string, name?: string): {
  item: SmartWalletItem;
  triageKind: 'bill_text' | 'plan_text';
  parsedBills: number;
} {
  const hash = createHash('sha256').update(text).digest('hex');
  const bills = parsePaymentBillText(text);
  const isBill = bills.length > 0;
  const itemKind: SmartWalletItem['itemKind'] = isBill ? 'bill_text' : 'plan_text';
  const id = randomUUID();
  const at = now();
  const rec = recommendTrip(db, scope, bills[0]?.txDate, text);
  if (isBill) {
    importPaymentBills(db, scope, null, text);
  }
  const detected = isBill
    ? { billCount: bills.length, totalFen: bills.reduce((s, b) => s + b.amountFen, 0), sampleDates: bills.slice(0, 3).map((b) => b.txDate) }
    : { rawSnippet: text.slice(0, 120), hint: '可一键转为规划草稿' };
  db.prepare(`INSERT INTO demo_smart_wallet_items (
      id, tenant_id, actor_id, item_kind, name, mime, size_bytes, content_hash, source_kind, status,
      detected_json, warnings_json, recommended_trip_id, recommended_confidence, version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'text/plain', ?, ?, 'text', 'unassigned', ?, '[]', ?, ?, 1, ?, ?)`)
    .run(id, scope.tenantId, scope.actorId, itemKind, name || (isBill ? `支付账单 (${bills.length} 笔)` : '出行话术速记'),
      Buffer.byteLength(text, 'utf8'), hash, JSON.stringify(detected), rec.tripId, rec.confidence, at, at);
  const row = db.prepare('SELECT * FROM demo_smart_wallet_items WHERE id = ?').get(id) as unknown as WalletRow;
  return { item: projectWallet(row), triageKind: itemKind, parsedBills: bills.length };
}

export async function assignWalletItemsToTrip(
  db: DatabaseSync,
  scope: Scope,
  options: ReceiptOptions,
  itemIds: string[],
  tripId: string,
  idempotencyKey: string,
) {
  tripDetail(db, scope, tripId);
  assertEvidenceEditable(db, scope, tripId);
  const walletDir = join(options.directory, '_wallet');
  const assigned: SmartWalletItem[] = [];
  for (const itemId of itemIds) {
    const row = db.prepare(`SELECT * FROM demo_smart_wallet_items WHERE id = ? AND tenant_id = ? AND actor_id = ?`)
      .get(itemId, scope.tenantId, scope.actorId) as unknown as WalletRow | undefined;
    if (!row) fail(404, 'WALLET_ITEM_NOT_FOUND', '未找到该待归属票据');
    if (row.status === 'assigned') {
      assigned.push(projectWallet(row));
      continue;
    }
    let attachmentId: string | null = null;
    if (row.storage_ref && ['receipt_file', 'xml', 'ofd', 'pdf', 'image'].includes(row.item_kind)) {
      const bytes = await readFile(join(walletDir, row.storage_ref));
      const detected = JSON.parse(row.detected_json) as { storageMime?: Upload['storageMime'] };
      const storageMime = detected.storageMime ?? (row.mime === 'application/ofd' ? 'application/pdf' : row.mime === 'application/xml' || row.mime === 'text/xml' ? 'text/plain' : row.mime as Upload['storageMime']);
      const upload: Upload = {
        id: randomUUID(),
        name: row.name,
        mime: row.mime as Upload['mime'],
        storageMime,
        bytes,
        hash: row.content_hash,
      };
      const items = await addReceiptAttachments(db, scope, tripId, `${idempotencyKey}:${itemId}`, options, [upload]);
      attachmentId = items[0]?.id ?? null;
    }
    db.prepare(`UPDATE demo_smart_wallet_items SET status = 'assigned', assigned_trip_id = ?, assigned_attachment_id = ?, version = version + 1, updated_at = ?
      WHERE id = ? AND tenant_id = ? AND actor_id = ?`)
      .run(tripId, attachmentId, now(), itemId, scope.tenantId, scope.actorId);
    const updated = db.prepare('SELECT * FROM demo_smart_wallet_items WHERE id = ?').get(itemId) as unknown as WalletRow;
    assigned.push(projectWallet(updated));
  }
  return assigned;
}

export function dismissWalletItem(db: DatabaseSync, scope: Scope, itemId: string) {
  const res = db.prepare(`UPDATE demo_smart_wallet_items SET status = 'dismissed', version = version + 1, updated_at = ?
    WHERE id = ? AND tenant_id = ? AND actor_id = ?`).run(now(), itemId, scope.tenantId, scope.actorId);
  if (!res.changes) fail(404, 'WALLET_ITEM_NOT_FOUND', '未找到该待归属记录');
  return { ok: true, id: itemId };
}
