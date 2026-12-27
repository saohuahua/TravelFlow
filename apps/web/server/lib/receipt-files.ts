import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getQuery, getRequestHeader, send, setResponseHeader, type H3Event } from 'h3';
import { createReceiptPool } from '@travelflow/ai-core/receipt/batch';
import { parseReceiptText, receiptVision, type VisionCall } from '@travelflow/ai-core/receipt/extract';
import { parseNativePdfInvoice } from '@travelflow/ai-core/receipt/native-invoice';
import type { InvoiceSourceKind, ReceiptAttachment, ReceiptExtraction, ReceiptMime, ReceiptSubtype, PaymentMethod } from '@travelflow/shared/receipt';
import { boundedBody, fail } from './demo-http';
import { notifyTripFollowUpChanged } from './concierge/service';
import type { Scope } from './demo-identity';
import { tripDetail, writeOnce } from './demo-repository';
import { transaction } from './sqlite';
import { assertEvidenceEditable } from './reimbursement-scope';
import { readPdfText } from './pdf-text';
import { recordTraceCall } from './trace-recorder';
import { isOfdArchive, isXmlInvoice, parseOfdInvoiceBuffer, parseXmlInvoiceBuffer } from './native-invoice-parser';

const scheduleExtraction = createReceiptPool(2);
const maxFiles = 8;
const maxFileBytes = 4 * 1024 * 1024;
const maxBodyBytes = 12 * 1024 * 1024 + 8_192;
const maxTripFiles = 48;
const maxPdfPages = 12;
const maxTextLength = 48_000;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const decoder = new TextDecoder('utf-8', { fatal: true });
const now = () => new Date().toISOString();

export type ReceiptOptions = { directory: string; live: boolean; manualOnly?: boolean; deepseekKey: string; studioKey: string; studioWorkspace: string };
export type Upload = { id: string; name: string; mime: ReceiptMime; storageMime: 'text/plain' | 'application/pdf' | 'image/png' | 'image/jpeg'; bytes: Buffer; hash: string };
type Stored = {
  id: string; original_name: string; mime: ReceiptMime; size_bytes: number;
  active_attempt: number; status: ReceiptAttachment['status']; result_json: string | null;
  meta_actual_mime: ReceiptMime | null; meta_source_kind: InvoiceSourceKind | null;
  meta_is_red_offset: number | null; meta_is_voided: number | null;
  meta_replaced_by_attachment_id: string | null; meta_replaced_by_doc_ref: string | null;
  meta_subtype: ReceiptSubtype | null; meta_payment_method: PaymentMethod | null;
  meta_pair_status: 'not_required' | 'complete' | 'incomplete_pair' | null;
};
const attachmentFields = `a.id, a.original_name, a.mime, a.size_bytes, a.active_attempt, x.status, x.result_json,
  m.actual_mime AS meta_actual_mime, m.source_kind AS meta_source_kind,
  m.is_red_offset AS meta_is_red_offset, m.is_voided AS meta_is_voided,
  m.replaced_by_attachment_id AS meta_replaced_by_attachment_id, m.replaced_by_doc_ref AS meta_replaced_by_doc_ref,
  m.subtype AS meta_subtype, m.payment_method AS meta_payment_method, m.pair_status AS meta_pair_status`;
const attachmentScope = `FROM demo_attachments a
  JOIN demo_trips t ON t.tenant_id = a.tenant_id AND t.actor_id = a.actor_id AND t.id = a.trip_id
  JOIN demo_attachment_attempts x ON x.attachment_id = a.id AND x.attempt = a.active_attempt
  LEFT JOIN demo_attachment_meta m ON m.attachment_id = a.id
  WHERE a.tenant_id = ? AND a.actor_id = ? AND a.trip_id = ?`;

export function receiptOptions(event: H3Event): ReceiptOptions {
  const config = useRuntimeConfig(event);
  const manualOnly = getQuery(event).channel === 'local';
  return { directory: resolve(config.demoAttachments || join(dirname(config.demoDatabase), 'attachments')),
    live: config.receiptMode === 'live' && !manualOnly, manualOnly, deepseekKey: config.receiptDeepseekKey,
    studioKey: config.receiptStudioKey, studioWorkspace: config.receiptStudioWorkspace };
}

export function identifyReceiptMime(bytes: Buffer, name = ''): { mime: ReceiptMime; storageMime: Upload['storageMime'] } | undefined {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' && bytes.subarray(12, 16).toString('ascii') === 'IHDR') {
    return { mime: 'image/png', storageMime: 'image/png' };
  }
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff' && bytes.subarray(-2).toString('hex') === 'ffd9') {
    return { mime: 'image/jpeg', storageMime: 'image/jpeg' };
  }
  if (/^%PDF-\d\.\d/.test(bytes.subarray(0, 8).toString('ascii'))) {
    return { mime: 'application/pdf', storageMime: 'application/pdf' };
  }
  if (isOfdArchive(bytes) || (/\.ofd$/i.test(name) && bytes.subarray(0, 4).toString('hex') === '504b0304')) {
    return { mime: 'application/ofd', storageMime: 'application/pdf' };
  }
  if (isXmlInvoice(bytes) || (/\.xml$/i.test(name) && bytes.length <= 2 * 1024 * 1024)) {
    try {
      const text = decoder.decode(bytes);
      if (text.trimStart().startsWith('<')) return { mime: 'application/xml', storageMime: 'text/plain' };
    } catch { /* fall through */ }
  }
  try {
    const text = decoder.decode(bytes);
    if (text.trim() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text) && text.length <= maxTextLength) {
      return { mime: 'text/plain', storageMime: 'text/plain' };
    }
  } catch { /* Only UTF-8 text files are accepted. */ }
}

const allowedDeclaredMimes = new Set([
  'application/octet-stream', 'text/plain', 'application/pdf', 'image/png', 'image/jpeg',
  'application/xml', 'text/xml', 'application/ofd', 'application/x-ofd', 'application/zip', '',
]);

export async function receiptUpload(event: H3Event) {
  const contentType = getRequestHeader(event, 'content-type');
  if (!contentType?.toLowerCase().startsWith('multipart/form-data;')) fail(422, 'INVALID_UPLOAD', '请用表单上传凭证');
  const bytes = await boundedBody(event, maxBodyBytes);
  let entries: [string, FormDataEntryValue][];
  try { entries = [...await new Response(new Uint8Array(bytes), { headers: { 'content-type': contentType } }).formData()]; }
  catch { fail(422, 'INVALID_UPLOAD', '无法读取凭证上传内容'); }
  if (!entries.length || entries.length > maxFiles) fail(422, 'UPLOAD_FILE_COUNT', '每次可上传 1 到 8 份凭证');
  return Promise.all(entries.map(async ([key, entry]): Promise<Upload> => {
    if (key !== 'files' || typeof entry === 'string' || !entry.size) fail(422, 'INVALID_UPLOAD', '请提供有效的凭证文件');
    if (entry.size > maxFileBytes) fail(413, 'FILE_TOO_LARGE', '每份凭证最多 4 MiB');
    const name = entry.name.split(/[\\/]/).at(-1)?.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 160) || '凭证';
    const file = Buffer.from(await entry.arrayBuffer());
    const identified = identifyReceiptMime(file, name);
    const declared = entry.type.toLowerCase();
    const compatible = identified && (
      declared === 'application/octet-stream' || declared === ''
      || declared === identified.mime
      || (identified.mime === 'application/xml' && (declared === 'text/xml' || declared === 'text/plain'))
      || (identified.mime === 'application/ofd' && (declared === 'application/x-ofd' || declared === 'application/zip'))
    );
    if (!identified || !compatible || !allowedDeclaredMimes.has(declared)) {
      fail(422, 'UNSUPPORTED_RECEIPT', '请上传内容与格式一致的 PNG、JPEG、PDF、XML、OFD 或 UTF-8 文本');
    }
    return { id: randomUUID(), name, mime: identified.mime, storageMime: identified.storageMime, bytes: file, hash: createHash('sha256').update(file).digest('hex') };
  }));
}

function project(row: Stored): ReceiptAttachment {
  const result = row.result_json ? JSON.parse(row.result_json) as ReceiptExtraction : undefined;
  const sourceKind: InvoiceSourceKind | undefined = row.meta_source_kind ?? result?.source?.sourceKind;
  return {
    id: row.id,
    name: row.original_name,
    mime: row.meta_actual_mime ?? row.mime,
    size: row.size_bytes,
    attempt: row.active_attempt,
    status: row.status,
    ...(result?.source ? { source: result.source } : {}),
    ...(sourceKind ? { sourceKind } : {}),
    ...(result?.fact ? { fact: result.fact } : {}),
    ...(result?.errorCode ? { errorCode: result.errorCode } : {}),
    ...(row.meta_is_red_offset ? { isRedOffset: true } : {}),
    ...(row.meta_is_voided ? { isVoided: true } : {}),
    ...(row.meta_replaced_by_attachment_id ? { replacedByAttachmentId: row.meta_replaced_by_attachment_id } : {}),
    ...(row.meta_replaced_by_doc_ref ? { replacedByDocRef: row.meta_replaced_by_doc_ref } : {}),
    ...(row.meta_subtype ? { subtype: row.meta_subtype } : {}),
    ...(row.meta_payment_method ? { paymentMethod: row.meta_payment_method } : {}),
    ...(row.meta_pair_status ? { pairStatus: row.meta_pair_status } : {}),
  };
}

export function listReceiptAttachments(db: DatabaseSync, scope: Scope, tripId: string) {
  tripDetail(db, scope, tripId);
  return (db.prepare(`SELECT ${attachmentFields} ${attachmentScope} ORDER BY a.rowid`)
    .all(scope.tenantId, scope.actorId, tripId) as Stored[]).map(project);
}

function readAttachment(db: DatabaseSync, scope: Scope, tripId: string, id: string) {
  if (!uuid.test(id)) fail(404, 'ATTACHMENT_NOT_FOUND', '未找到这份凭证');
  const row = db.prepare(`SELECT ${attachmentFields} ${attachmentScope} AND a.id = ?`).get(scope.tenantId, scope.actorId, tripId, id);
  if (!row) fail(404, 'ATTACHMENT_NOT_FOUND', '未找到这份凭证');
  return project(row as Stored);
}

export async function openReceiptFile(options: ReceiptOptions, id: string) {
  if (!uuid.test(id)) throw new Error('Invalid attachment storage ID');
  const root = await realpath(options.directory);
  const path = join(root, id);
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size < 1 || stat.size > maxFileBytes || await realpath(path) !== path) throw new Error('Invalid attachment storage entry');
  return readFile(path);
}

export async function downloadReceipt(db: DatabaseSync, scope: Scope, tripId: string, id: string, options: ReceiptOptions) {
  const attachment = readAttachment(db, scope, tripId, id);
  try { return { attachment, bytes: await openReceiptFile(options, id) }; }
  catch { fail(404, 'ATTACHMENT_UNAVAILABLE', '原文件暂不可用'); }
}

export async function sendReceipt(event: H3Event, db: DatabaseSync, owner: Scope, tripId: string, id: string) {
  const { attachment, bytes } = await downloadReceipt(db, owner, tripId, id, receiptOptions(event));
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  if (getQuery(event).preview === 'lines') {
    if (attachment.mime === 'text/plain' || attachment.mime === 'application/xml' || attachment.mime === 'text/xml') {
      return [{ page: 1, text: decoder.decode(bytes) }];
    }
    if (attachment.mime === 'application/pdf') {
      const result = await readPdfText(bytes, maxPdfPages, maxTextLength);
      if ('pages' in result) return result.pages;
    }
    fail(422, 'NO_TEXT', '无法定位文字，请下载原件核对。');
  }
  const name = encodeURIComponent(attachment.name.toWellFormed()).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
  setResponseHeader(event, 'Content-Disposition', `attachment; filename*=UTF-8''${name}`);
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
  setResponseHeader(event, 'Content-Security-Policy', 'sandbox');
  return send(event, bytes, attachment.mime);
}

export async function extractReceiptBuffer(options: ReceiptOptions, mime: ReceiptMime, bytes: Buffer, fileName: string, observe: (call: VisionCall) => void): Promise<ReceiptExtraction> {
  if (mime === 'application/xml' || mime === 'text/xml') return parseXmlInvoiceBuffer(bytes, fileName);
  if (mime === 'application/ofd') return parseOfdInvoiceBuffer(bytes, fileName);
  if (mime === 'text/plain') {
    const res = parseReceiptText([{ page: 1, text: decoder.decode(bytes) }], 'text');
    return { ...res, source: { ...res.source, sourceKind: 'text' } };
  }
  if (mime === 'application/pdf') {
    const source = { mode: 'local' as const, provider: 'pdf', sourceKind: 'pdf' as const };
    const result = await readPdfText(bytes, maxPdfPages, maxTextLength);
    if (!('pages' in result)) {
      return { status: result.code === 'PDF_UNREADABLE' ? 'failed' : 'needs_review', source, errorCode: result.code };
    }
    const native = parseNativePdfInvoice(result.pages, fileName);
    if (native) return native;
    const res = parseReceiptText(result.pages, 'pdf');
    return { ...res, source: { ...res.source, sourceKind: 'pdf' } };
  }
  if (!options.live) return { status: 'needs_review', source: { mode: options.manualOnly ? 'local' : 'mock', provider: 'manual', sourceKind: 'vlm' }, errorCode: 'VISION_MANUAL_REVIEW' };
  const studio = { provider: 'model-studio' as const, key: options.studioKey, workspace: options.studioWorkspace };
  if (!options.deepseekKey) {
    const res = await receiptVision(studio, mime, bytes, fetch, observe);
    return { ...res, source: { ...res.source, sourceKind: 'vlm' } };
  }
  const primary = await receiptVision({ provider: 'deepseek', key: options.deepseekKey }, mime, bytes, fetch, observe);
  if (!primary.errorCode || !options.studioKey || !options.studioWorkspace) {
    return { ...primary, source: { ...primary.source, sourceKind: 'vlm' } };
  }
  const alternative = await receiptVision(studio, mime, bytes, fetch, observe);
  return { ...alternative, source: { ...alternative.source, sourceKind: 'vlm', fallbackFrom: primary.source.provider } };
}

function upsertAttachmentMeta(db: DatabaseSync, scope: Scope, attachmentId: string, mime: ReceiptMime, result: ReceiptExtraction) {
  const fact = result.fact;
  const sourceKind: InvoiceSourceKind = result.source?.sourceKind
    ?? (mime === 'application/xml' || mime === 'text/xml' ? 'native_xml'
      : mime === 'application/ofd' ? 'native_ofd'
        : mime === 'application/pdf' ? 'pdf'
          : mime === 'text/plain' ? 'text' : 'vlm');
  const subtype: ReceiptSubtype = fact?.subtype ?? (fact?.kind === 'itinerary_sheet' ? 'itinerary_sheet' : 'standard');
  db.prepare(`INSERT INTO demo_attachment_meta (
      attachment_id, tenant_id, actor_id, actual_mime, source_kind, tax_fen, buyer_tax_id, seller_tax_id,
      is_red_offset, is_voided, replaced_by_doc_ref, subtype, payment_method, pair_status, occurred_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_required', ?, ?)
    ON CONFLICT (attachment_id) DO UPDATE SET
      source_kind = excluded.source_kind,
      tax_fen = excluded.tax_fen,
      buyer_tax_id = excluded.buyer_tax_id,
      seller_tax_id = excluded.seller_tax_id,
      is_red_offset = CASE WHEN demo_attachment_meta.is_red_offset = 1 THEN 1 ELSE excluded.is_red_offset END,
      is_voided = CASE WHEN demo_attachment_meta.is_voided = 1 THEN 1 ELSE excluded.is_voided END,
      replaced_by_doc_ref = COALESCE(demo_attachment_meta.replaced_by_doc_ref, excluded.replaced_by_doc_ref),
      subtype = excluded.subtype,
      occurred_at = excluded.occurred_at,
      updated_at = excluded.updated_at`)
    .run(
      attachmentId, scope.tenantId, scope.actorId, mime, sourceKind,
      fact?.taxFen ?? null, fact?.buyerTaxId ?? null, fact?.sellerTaxId ?? null,
      fact?.isRedOffset ? 1 : 0, fact?.isVoided ? 1 : 0, fact?.replacedByDocRef ?? null,
      subtype, fact?.paymentMethod ?? 'personal_advance', fact?.occurredAt ?? null, now(),
    );
}

function beginAttempt(db: DatabaseSync, id: string, attempt: number) {
  db.prepare(`INSERT INTO demo_attachment_attempts (attachment_id, attempt, status, started_at)
    VALUES (?, ?, 'processing', ?)`).run(id, attempt, now());
}

async function complete(db: DatabaseSync, scope: Scope, options: ReceiptOptions, id: string, mime: ReceiptMime, name: string, attempt: number, bytes?: Buffer) {
  let result: ReceiptExtraction;
  const runId = 'receipt-' + id;
  const onCall = (call: VisionCall) => recordTraceCall(db, scope, {
    runId, branchId: '', revision: attempt, resourceKind: 'receipt',
    observation: { ...call, stage: 'vision', attempt: call.provider === 'deepseek' || !options.deepseekKey ? 1 : 2,
      spanId: `${runId}:vision:${attempt}:${call.provider}`, parentSpanId: `${runId}:${attempt}`,
      usageSource: call.totalTokens === undefined ? 'unavailable' : 'provider' },
  });
  try { result = await scheduleExtraction(async () => extractReceiptBuffer(options, mime, bytes ?? await openReceiptFile(options, id), name, onCall)); }
  catch { result = { status: 'failed', source: { mode: 'local', provider: 'storage' }, errorCode: 'ATTACHMENT_UNAVAILABLE' }; }
  db.prepare(`UPDATE demo_attachment_attempts SET status = ?, result_json = ?, finished_at = ?
    WHERE attachment_id = ? AND attempt = ? AND status = 'processing'`).run(result.status, JSON.stringify(result), now(), id, attempt);
  upsertAttachmentMeta(db, scope, id, mime, result);
}

export async function addReceiptAttachments(db: DatabaseSync, scope: Scope, tripId: string, key: string, options: ReceiptOptions, files: Upload[]) {
  tripDetail(db, scope, tripId);
  const staged: Upload[] = [];
  const kept = new Set<string>();
  await mkdir(options.directory, { recursive: true });
  const root = await realpath(options.directory);
  try {
    for (const file of files) {
      await writeFile(join(root, file.id), file.bytes, { flag: 'wx', mode: 0o600 });
      staged.push(file);
    }
    const created = writeOnce(db, scope, 'receipts.upload', key, { tripId, files: files.map(({ hash, name, mime }) => [hash, name, mime]) }, () => {
      assertEvidenceEditable(db, scope, tripId);
      const owned = [scope.tenantId, scope.actorId, tripId] as const;
      const count = db.prepare('SELECT COUNT(*) AS count FROM demo_attachments WHERE tenant_id = ? AND actor_id = ? AND trip_id = ?').get(...owned);
      let total = Number(count?.count);
      const find = db.prepare('SELECT id FROM demo_attachments WHERE tenant_id = ? AND actor_id = ? AND trip_id = ? AND content_hash = ?');
      const insert = db.prepare('INSERT INTO demo_attachments VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)');
      const insertMeta = db.prepare(`INSERT INTO demo_attachment_meta (
        attachment_id, tenant_id, actor_id, actual_mime, source_kind, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
      const added: string[] = [];
      const items = files.map(({ id, hash, name, mime, storageMime, bytes }) => {
        const duplicate = find.get(...owned, hash);
        if (duplicate) return { id: String(duplicate.id), duplicate: true };
        if (++total > maxTripFiles) fail(422, 'TRIP_FILE_LIMIT', '该行程的凭证数量已达到上限');
        insert.run(id, ...owned, name, storageMime, bytes.length, hash, now());
        const initialKind: InvoiceSourceKind = mime === 'application/xml' || mime === 'text/xml' ? 'native_xml'
          : mime === 'application/ofd' ? 'native_ofd' : mime === 'application/pdf' ? 'pdf' : mime === 'text/plain' ? 'text' : 'vlm';
        insertMeta.run(id, scope.tenantId, scope.actorId, mime, initialKind, now());
        beginAttempt(db, id, 1);
        added.push(id);
        return { id, duplicate: false };
      });
      return { items, added };
    });
    if (created.created) {
      for (const id of created.value.added) kept.add(id);
      const pending = files.filter(({ id }) => kept.has(id));
      await Promise.all(pending.map(({ id, mime, name, bytes }) => complete(db, scope, options, id, mime, name, 1, bytes)));
      if (created.value.added.length) notifyTripFollowUpChanged(db, scope, tripId, 'evidence_changed');
    }
    return created.value.items.map(({ id, duplicate }) => ({ ...readAttachment(db, scope, tripId, id), duplicate }));
  } finally {
    await Promise.allSettled(staged.filter(({ id }) => !kept.has(id)).map(({ id }) => unlink(join(root, id))));
  }
}

export async function retryReceipt(db: DatabaseSync, scope: Scope, tripId: string, id: string, attempt: number, key: string, options: ReceiptOptions) {
  const result = writeOnce(db, scope, 'receipts.retry', key, { tripId, id, attempt }, () => {
    const current = readAttachment(db, scope, tripId, id);
    assertEvidenceEditable(db, scope, tripId);
    if (current.attempt !== attempt || current.status === 'processing') fail(409, 'RECEIPT_ATTEMPT_CHANGED', '识别正在进行或已更新');
    const next = attempt + 1;
    db.prepare('UPDATE demo_attachments SET active_attempt = ? WHERE id = ? AND active_attempt = ?').run(next, id, attempt);
    beginAttempt(db, id, next);
    return { attempt: next, mime: current.mime, name: current.name };
  });
  if (result.created) {
    await complete(db, scope, options, id, result.value.mime, result.value.name, result.value.attempt);
    notifyTripFollowUpChanged(db, scope, tripId, 'evidence_changed');
  }
  return readAttachment(db, scope, tripId, id);
}

export function linkRedOffsetReplacement(
  db: DatabaseSync,
  scope: Scope,
  tripId: string,
  input: { oldAttachmentId: string; newAttachmentId?: string; replacedByDocRef?: string; markType: 'red_offset' | 'voided' },
) {
  assertEvidenceEditable(db, scope, tripId);
  const oldAtt = readAttachment(db, scope, tripId, input.oldAttachmentId);
  let targetDocRef = input.replacedByDocRef ?? null;
  if (input.newAttachmentId) {
    if (input.newAttachmentId === input.oldAttachmentId) fail(422, 'INVALID_REPLACEMENT', '不能将旧票关联到自身');
    const newAtt = readAttachment(db, scope, tripId, input.newAttachmentId);
    targetDocRef = newAtt.fact?.documentRef ?? targetDocRef;
  }
  const sourceKind: InvoiceSourceKind = oldAtt.sourceKind ?? 'text';
  db.prepare(`INSERT INTO demo_attachment_meta (
      attachment_id, tenant_id, actor_id, actual_mime, source_kind, is_red_offset, is_voided,
      replaced_by_attachment_id, replaced_by_doc_ref, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (attachment_id) DO UPDATE SET
      is_red_offset = excluded.is_red_offset,
      is_voided = excluded.is_voided,
      replaced_by_attachment_id = excluded.replaced_by_attachment_id,
      replaced_by_doc_ref = excluded.replaced_by_doc_ref,
      updated_at = excluded.updated_at`)
    .run(
      oldAtt.id, scope.tenantId, scope.actorId, oldAtt.mime, sourceKind,
      input.markType === 'red_offset' ? 1 : 0, input.markType === 'voided' ? 1 : 0,
      input.newAttachmentId ?? null, targetDocRef, now(),
    );
  return readAttachment(db, scope, tripId, oldAtt.id);
}

export function restoreReceiptProcessing(db: DatabaseSync) {
  transaction(db, () => db.prepare(`UPDATE demo_attachment_attempts SET status = 'failed', result_json = ?, finished_at = ?
    WHERE status = 'processing'`).run(JSON.stringify({ status: 'failed', source: { mode: 'local', provider: 'storage' },
    errorCode: 'RECEIPT_INTERRUPTED' }), now()));
}
