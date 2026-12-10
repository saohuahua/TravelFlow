import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getRequestHeader, send, setResponseHeader, type H3Event } from 'h3';
import { parseReceiptText, receiptVision } from '@travelflow/ai-core/receipt/extract';
import type { ReceiptAttachment, ReceiptExtraction, ReceiptMime } from '@travelflow/shared/receipt';
import { boundedBody, fail } from './demo-http';
import type { Scope } from './demo-identity';
import { tripDetail, writeOnce } from './demo-repository';
import { transaction } from './sqlite';
import { assertEvidenceEditable } from './reimbursement-scope';

const maxFiles = 8;
const maxFileBytes = 4 * 1024 * 1024;
const maxBodyBytes = 12 * 1024 * 1024 + 8_192;
const maxTripFiles = 48;
const maxPdfPages = 12;
const maxTextLength = 48_000;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const decoder = new TextDecoder('utf-8', { fatal: true });
const now = () => new Date().toISOString();

type Options = { directory: string; live: boolean; deepseekKey: string; studioKey: string; studioWorkspace: string };
type Upload = { id: string; name: string; mime: ReceiptMime; bytes: Buffer; hash: string };
type Stored = { id: string; original_name: string; mime: ReceiptMime; size_bytes: number;
  active_attempt: number; status: ReceiptAttachment['status']; result_json: string | null };
const attachmentFields = `a.id, a.original_name, a.mime, a.size_bytes, a.active_attempt, x.status, x.result_json`;
const attachmentScope = `FROM demo_attachments a
  JOIN demo_trips t ON t.tenant_id = a.tenant_id AND t.actor_id = a.actor_id AND t.id = a.trip_id
  JOIN demo_attachment_attempts x ON x.attachment_id = a.id AND x.attempt = a.active_attempt
  WHERE a.tenant_id = ? AND a.actor_id = ? AND a.trip_id = ?`;

export function receiptOptions(event: H3Event): Options {
  const config = useRuntimeConfig(event);
  return { directory: resolve(config.demoAttachments || join(dirname(config.demoDatabase), 'attachments')),
    live: config.receiptMode === 'live', deepseekKey: config.receiptDeepseekKey,
    studioKey: config.receiptStudioKey, studioWorkspace: config.receiptStudioWorkspace };
}

function identifyMime(bytes: Buffer): ReceiptMime | undefined {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' && bytes.subarray(12, 16).toString('ascii') === 'IHDR') return 'image/png';
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff' && bytes.subarray(-2).toString('hex') === 'ffd9') return 'image/jpeg';
  if (/^%PDF-\d\.\d/.test(bytes.subarray(0, 8).toString('ascii'))) return 'application/pdf';
  try {
    const text = decoder.decode(bytes);
    if (text.trim() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text) && text.length <= maxTextLength) return 'text/plain';
  } catch { /* Only UTF-8 text files are accepted. */ }
}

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
    const file = Buffer.from(await entry.arrayBuffer());
    const mime = identifyMime(file);
    const declared = entry.type.toLowerCase();
    if (!mime || (declared !== 'application/octet-stream' && declared !== mime)) {
      fail(422, 'UNSUPPORTED_RECEIPT', '请上传内容与格式一致的 PNG、JPEG、PDF 或 UTF-8 文本');
    }
    const name = entry.name.split(/[\\/]/).at(-1)?.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 160) || '凭证';
    return { id: randomUUID(), name, mime, bytes: file, hash: createHash('sha256').update(file).digest('hex') };
  }));
}

function project(row: Stored): ReceiptAttachment {
  const result = row.result_json ? JSON.parse(row.result_json) as ReceiptExtraction : undefined;
  return { id: row.id, name: row.original_name, mime: row.mime, size: row.size_bytes, attempt: row.active_attempt,
    status: row.status, ...(result?.source ? { source: result.source } : {}),
    ...(result?.fact ? { fact: result.fact } : {}), ...(result?.errorCode ? { errorCode: result.errorCode } : {}) };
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

export async function openReceiptFile(options: Options, id: string) {
  if (!uuid.test(id)) throw new Error('Invalid attachment storage ID');
  const root = await realpath(options.directory);
  const path = join(root, id);
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size < 1 || stat.size > maxFileBytes || await realpath(path) !== path) throw new Error('Invalid attachment storage entry');
  return readFile(path);
}

export async function downloadReceipt(db: DatabaseSync, scope: Scope, tripId: string, id: string, options: Options) {
  const attachment = readAttachment(db, scope, tripId, id);
  try { return { attachment, bytes: await openReceiptFile(options, id) }; }
  catch { fail(404, 'ATTACHMENT_UNAVAILABLE', '原文件暂不可用'); }
}

export async function sendReceipt(event: H3Event, db: DatabaseSync, owner: Scope, tripId: string, id: string) {
  const { attachment, bytes } = await downloadReceipt(db, owner, tripId, id, receiptOptions(event));
  const name = encodeURIComponent(attachment.name.toWellFormed()).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
  setResponseHeader(event, 'Content-Disposition', `attachment; filename*=UTF-8''${name}`);
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
  setResponseHeader(event, 'Content-Security-Policy', 'sandbox');
  return send(event, bytes, attachment.mime);
}

async function extract(options: Options, mime: ReceiptMime, bytes: Buffer): Promise<ReceiptExtraction> {
  if (mime === 'text/plain') return parseReceiptText([{ page: 1, text: decoder.decode(bytes) }], 'text');
  if (mime === 'application/pdf') {
    const { getDocumentProxy } = await import('unpdf');
    const source = { mode: 'local' as const, provider: 'pdf' };
    try {
      const pdf = await getDocumentProxy(new Uint8Array(bytes), { useWorkerFetch: false, useSystemFonts: false, stopAtErrors: true });
      try {
        if (pdf.numPages > maxPdfPages) return { status: 'needs_review', source, errorCode: 'PDF_PAGE_LIMIT' };
        const pages: { page: number; text: string }[] = [];
        let length = 0;
        for (let page = 1; page <= pdf.numPages; page++) {
          const data = await (await pdf.getPage(page)).getTextContent();
          const text = data.items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('');
          length += text.length;
          if (length > maxTextLength) return { status: 'needs_review', source, errorCode: 'PDF_TEXT_LIMIT' };
          pages.push({ page, text });
        }
        if (pages.every(({ text }) => !text.trim())) return { status: 'needs_review', source, errorCode: 'PDF_IMAGE_PAGE' };
        return parseReceiptText(pages, 'pdf');
      } finally { await pdf.loadingTask.destroy(); }
    } catch { return { status: 'failed', source, errorCode: 'PDF_UNREADABLE' }; }
  }
  if (!options.live) return { status: 'needs_review', source: { mode: 'mock', provider: 'manual' }, errorCode: 'VISION_MANUAL_REVIEW' };
  const studio = { provider: 'model-studio' as const, key: options.studioKey, workspace: options.studioWorkspace };
  if (!options.deepseekKey) return receiptVision(studio, mime, bytes);
  const primary = await receiptVision({ provider: 'deepseek', key: options.deepseekKey }, mime, bytes);
  if (!primary.errorCode || !options.studioKey || !options.studioWorkspace) return primary;
  const alternative = await receiptVision(studio, mime, bytes);
  return { ...alternative, source: { ...alternative.source, fallbackFrom: primary.source.provider } };
}

function beginAttempt(db: DatabaseSync, id: string, attempt: number) {
  db.prepare(`INSERT INTO demo_attachment_attempts (attachment_id, attempt, status, started_at)
    VALUES (?, ?, 'processing', ?)`).run(id, attempt, now());
}

async function complete(db: DatabaseSync, options: Options, id: string, mime: ReceiptMime, attempt: number, bytes?: Buffer) {
  let result: ReceiptExtraction;
  try { result = await extract(options, mime, bytes ?? await openReceiptFile(options, id)); }
  catch { result = { status: 'failed', source: { mode: 'local', provider: 'storage' }, errorCode: 'ATTACHMENT_UNAVAILABLE' }; }
  db.prepare(`UPDATE demo_attachment_attempts SET status = ?, result_json = ?, finished_at = ?
    WHERE attachment_id = ? AND attempt = ? AND status = 'processing'`).run(result.status, JSON.stringify(result), now(), id, attempt);
}

export async function addReceiptAttachments(db: DatabaseSync, scope: Scope, tripId: string, key: string, options: Options, files: Upload[]) {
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
      const added: string[] = [];
      const items = files.map(({ id, hash, name, mime, bytes }) => {
        const duplicate = find.get(...owned, hash);
        if (duplicate) return { id: String(duplicate.id), duplicate: true };
        if (++total > maxTripFiles) fail(422, 'TRIP_FILE_LIMIT', '该行程的凭证数量已达到上限');
        insert.run(id, ...owned, name, mime, bytes.length, hash, now());
        beginAttempt(db, id, 1);
        added.push(id);
        return { id, duplicate: false };
      });
      return { items, added };
    });
    if (created.created) {
      for (const id of created.value.added) kept.add(id);
      const pending = files.filter(({ id }) => kept.has(id));
      for (let index = 0; index < pending.length; index += 2) {
        await Promise.all(pending.slice(index, index + 2).map(({ id, mime, bytes }) => complete(db, options, id, mime, 1, bytes)));
      }
    }
    return created.value.items.map(({ id, duplicate }) => ({ ...readAttachment(db, scope, tripId, id), duplicate }));
  } finally {
    await Promise.allSettled(staged.filter(({ id }) => !kept.has(id)).map(({ id }) => unlink(join(root, id))));
  }
}

export async function retryReceipt(db: DatabaseSync, scope: Scope, tripId: string, id: string, attempt: number, key: string, options: Options) {
  const result = writeOnce(db, scope, 'receipts.retry', key, { tripId, id, attempt }, () => {
    const current = readAttachment(db, scope, tripId, id);
    assertEvidenceEditable(db, scope, tripId);
    if (current.attempt !== attempt || current.status === 'processing') fail(409, 'RECEIPT_ATTEMPT_CHANGED', '识别正在进行或已更新');
    const next = attempt + 1;
    db.prepare('UPDATE demo_attachments SET active_attempt = ? WHERE id = ? AND active_attempt = ?').run(next, id, attempt);
    beginAttempt(db, id, next);
    return { attempt: next, mime: current.mime };
  });
  if (result.created) await complete(db, options, id, result.value.mime, result.value.attempt);
  return readAttachment(db, scope, tripId, id);
}

export function restoreReceiptProcessing(db: DatabaseSync) {
  transaction(db, () => db.prepare(`UPDATE demo_attachment_attempts SET status = 'failed', result_json = ?, finished_at = ?
    WHERE status = 'processing'`).run(JSON.stringify({ status: 'failed', source: { mode: 'local', provider: 'storage' },
    errorCode: 'RECEIPT_INTERRUPTED' }), now()));
}
