import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { zipSync } from 'fflate';
import { launchBuiltServer } from './built-server.mjs';
import { receiptPdf } from './receipt-fixtures.mjs';

const origin = 'http://127.0.0.1:4207';
const searchPath = '/api/knowledge';
let directory;
let stop;

async function request(path, { body, cookie, key = crypto.randomUUID(), status = 200 } = {}) {
  const response = await fetch(origin + path, {
    method: body ? 'POST' : 'GET', body,
    headers: { ...(cookie && { cookie }), ...(body && { origin, 'idempotency-key': key }) },
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, status, `${path} returned ${response.status}: ${response.ok ? '' : await response.clone().text()}`);
  return response;
}

async function login(accountId) {
  const response = await fetch(origin + '/api/auth/demo', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ accountId }),
  });
  assert.equal(response.status, 204);
  return response.headers.get('set-cookie').split(';')[0];
}

function file(name, bytes) {
  const form = new FormData();
  form.set('file', new Blob([bytes]), name);
  return form;
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'travelflow-knowledge-'));
  stop = await launchBuiltServer(origin, {
    NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_DEMO_DATABASE: join(directory, 'knowledge.sqlite'),
  });
});

after(async () => {
  await stop?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('new originals are indexed from their own bytes and only their owner can use the evidence', async () => {
  const cookie = await login('chen-yu');
  const coworker = await login('test-colleague');
  const foreign = await login('test-other-tenant');
  const unique = `retrieval${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`;
  const question = `${searchPath}?q=${encodeURIComponent(unique + ' 怎么办理？')}`;
  assert.deepEqual((await (await request(question, { cookie })).json()).matches, []);
  const markdown = `# 值班交通\n\n运营组专用凭据号是 ${unique}。接驳单附夜班记录。\n`;
  const added = await (await request(searchPath, { cookie, body: file('运行手册.md', markdown), status: 201 })).json();
  const repeat = await (await request(searchPath, { cookie, body: file('再传.md', markdown), status: 200 })).json();
  assert.equal(repeat.document.id, added.document.id);
  const result = await (await request(question, { cookie })).json();
  assert.equal(result.documents.length, 1);
  assert.equal(result.matches[0].documentId, added.document.id);
  assert.match(result.matches[0].text, new RegExp(unique));
  assert.match(result.matches[0].locator, /值班交通.*第 3 行/);
  assert.equal(await (await request(added.document.downloadUrl, { cookie })).text(), markdown);
  for (const other of [coworker, foreign]) {
    assert.deepEqual((await (await request(question, { cookie: other })).json()).matches, []);
    await request(added.document.downloadUrl, { cookie: other, status: 404 });
  }
  await request(question, { status: 401 });
  await request(searchPath, { cookie, body: file('伪造.pdf', markdown), status: 422 });

  const pdf = receiptPdf(['Night shuttle approval needs the violet stub.']);
  const fromPdf = await (await request(searchPath, { cookie, body: file('shuttle.pdf', pdf), status: 201 })).json();
  const pdfMatches = (await (await request(`${searchPath}?q=violet%20stub`, { cookie })).json()).matches;
  assert.equal(pdfMatches[0].documentId, fromPdf.document.id);
  assert.equal(pdfMatches[0].locator, '第 1 页');
  assert.deepEqual(Buffer.from(await (await request(fromPdf.document.downloadUrl, { cookie })).arrayBuffer()), pdf);
  await request(searchPath, { cookie, body: file('无文字.pdf', receiptPdf([''])), status: 422 });

  const xml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>蓝曜通勤需附工班号</w:t></w:r></w:p></w:body></w:document>';
  const word = zipSync({ '[Content_Types].xml': Buffer.from('<Types/>'), 'word/document.xml': Buffer.from(xml) });
  const fromDocx = await (await request(searchPath, { cookie, body: file('接驳指南.docx', word), status: 201 })).json();
  const wordMatches = (await (await request(`${searchPath}?q=${encodeURIComponent('蓝曜通勤需要什么')}`, { cookie })).json()).matches;
  assert.equal(wordMatches[0].documentId, fromDocx.document.id);
  assert.equal(wordMatches[0].locator, '第 1 段');
  assert.match(wordMatches[0].text, /工班号/);
  const tenantPolicies = (await (await request('/api/policies', { cookie })).json());
  assert.equal(tenantPolicies.length, 18);
});
