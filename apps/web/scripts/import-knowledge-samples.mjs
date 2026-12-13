import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';

const target = process.argv[2];
const origin = target ? new URL(target === '--download-only' ? 'http://localhost' : target) : null;
const downloadOnly = target === '--download-only';
if (!origin || !['http:', 'https:'].includes(origin.protocol)
  || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)
  || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
  throw new Error('Use --download-only or specify the local demo server origin, e.g. http://127.0.0.1:3000');
}
const inputs = JSON.parse(await readFile(new URL('../../../docs/real-ai/knowledge-sources.json', import.meta.url), 'utf8'));
const directory = new URL('../../../.data/knowledge-sources/', import.meta.url);
const maxBytes = 8 * 1024 * 1024;
await mkdir(directory, { recursive: true });

async function download(address) {
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Expected an HTTPS source URL');
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(25_000) });
  if (!response.ok || !response.body) throw new Error('PDF download failed with HTTP ' + response.status);
  let count = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    count += chunk.byteLength;
    if (count > maxBytes) throw new Error('PDF exceeds the upload size limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, count);
}

function verify(bytes, expected) {
  if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-' || createHash('sha256').update(bytes).digest('hex') !== expected) {
    throw new Error('The source file does not match the recorded PDF and SHA-256');
  }
}

async function load({ name, sourceUrl, downloadUrl, sha256 }) {
  if (!/^[\p{L}\p{N} ._-]+\.pdf$/iu.test(name)) throw new Error('Invalid source filename');
  const file = new URL(encodeURIComponent(name), directory);
  const current = await stat(file).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (current && (!current.isFile() || current.size > maxBytes)) throw new Error('Invalid local source file');
  const bytes = current ? await readFile(file) : await download(downloadUrl ?? sourceUrl);
  verify(bytes, sha256);
  if (!current) await writeFile(file, bytes, { flag: 'wx' });
  return bytes;
}

let cookie;
if (!downloadOnly) {
  const response = await fetch(new URL('/api/auth/demo', origin), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { origin: origin.origin, 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: 'chen-yu' }),
  });
  cookie = response.headers.get('set-cookie')?.split(';')[0];
  if (response.status !== 204 || !cookie) throw new Error('Could not sign in to the local demo');
}

let failures = 0;
for (const source of inputs) {
  try {
    const bytes = await load(source);
    if (downloadOnly) { console.log('已核对原件 ' + source.name); continue; }
    const form = new FormData();
    form.set('file', new Blob([bytes], { type: 'application/pdf' }), source.name);
    form.set('sourceUrl', source.sourceUrl);
    const response = await fetch(new URL('/api/knowledge', origin), {
      method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(40_000),
      headers: { cookie, origin: origin.origin, 'idempotency-key': randomUUID() },
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.code + ' ' + result.message);
    console.log((result.duplicate ? '已存在 ' : '已导入 ') + source.name);
  } catch (error) {
    failures++;
    console.error(source.name + ' ' + error.message);
  }
}
if (failures) process.exitCode = 1;
