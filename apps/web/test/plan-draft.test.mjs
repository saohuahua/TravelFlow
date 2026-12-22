import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { SaxesParser } from 'saxes';
import { extractText } from 'unpdf';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4188';
let directory;
let database;
let stop;

function request(path, { cookie, method, body, key, headers, ...opts } = {}) {
  return fetch(`${origin}/api${path}`, {
    method, ...opts, headers: {
      ...(method && method !== 'GET' ? { origin } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}), ...(key ? { 'idempotency-key': key } : {}), ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
}

async function json(response, status) {
  assert.equal(response.status, status, `Status for ${new URL(response.url).pathname}`);
  return response.json();
}

async function login(accountId) {
  const response = await request('/auth/demo', { method: 'POST', body: { accountId } });
  assert.equal(response.status, 204);
  return response.headers.get('set-cookie').split(';', 1)[0];
}

const sampleBody = () => ({
  title: '去上海出差',
  city: '上海',
  startDate: '2026-12-20',
  endDate: '2026-12-22',
  items: [
    { id: 'i1', day: 1, order: 0, title: '高铁到上海', kind: 'transport', startAt: '2026-12-20T08:00', endAt: '2026-12-20T12:00', source: 'user', note: '靠窗' },
    { id: 'i2', day: 3, order: 0, title: '客户会议', kind: 'meeting', startAt: '2026-12-22T09:30', endAt: '2026-12-22T11:00', place: '张江', source: 'suggestion' },
  ],
  checks: [{ id: 'c1', label: '证件随身携带', done: false }],
  refs: [{ versionId: 'policy-v1', anchorId: 'stay-limit', appliesOn: ['2026-12-20'] }],
  tags: ['规划草案'],
});

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'travelflow-plan-test-'));
  database = join(directory, 'demo.sqlite');
  stop = await launchBuiltServer(origin, {
    NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: database,
  });
});

after(async () => {
  await stop?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('plan draft lifecycle keeps versions, ownership and export previews intact', async () => {
  const cookie = await login('chen-yu');
  const other = await login('test-other-tenant');

  const created = await json(await request('/plans', { method: 'POST', cookie, key: 'plan-create-1', body: { body: sampleBody() } }), 200);
  assert.equal(created.version, 1);
  assert.equal(created.body.items.length, 2);
  const replay = await json(await request('/plans', { method: 'POST', cookie, key: 'plan-create-1', body: { body: sampleBody() } }), 200);
  assert.equal(replay.id, created.id);

  const body = sampleBody();
  body.checks = [{ id: 'c1', label: '证件随身携带', done: true }];
  const saved = await json(await request(`/plans/${created.id}`, { method: 'PATCH', cookie, key: 'plan-save-1', body: { expectedVersion: 1, body } }), 200);
  assert.equal(saved.version, 2);
  const stale = await request(`/plans/${created.id}`, { method: 'PATCH', cookie, key: 'plan-save-2', body: { expectedVersion: 1, body } });
  assert.equal(stale.status, 409);

  const preview = await json(await request(`/plans/${created.id}/preview`, {
    method: 'POST', cookie, body: { expectedVersion: 2, format: 'pdf', includeFields: [] },
  }), 200);
  assert.equal(preview.view.includedFields.length, 0);
  assert.equal(preview.view.days[0].items[0].note, undefined);
  const withNotes = await json(await request(`/plans/${created.id}/preview`, {
    method: 'POST', cookie, body: { expectedVersion: 2, format: 'pdf', includeFields: ['notes'] },
  }), 200);
  assert.equal(withNotes.view.days[0].items[0].note, '靠窗');
  assert.match(preview.previewHash, /^[a-f0-9]{32}$/);

  const pdf = await request(`/plans/${created.id}/export`, {
    method: 'POST', cookie, body: { expectedVersion: 2, format: 'pdf', includeFields: [], previewHash: preview.previewHash },
  });
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type'), /application\/pdf/);
  assert.match(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), /^%PDF-/);
  const docxPreview = await json(await request(`/plans/${created.id}/preview`, {
    method: 'POST', cookie, body: { expectedVersion: 2, format: 'docx', includeFields: [] },
  }), 200);
  const docx = await request(`/plans/${created.id}/export`, {
    method: 'POST', cookie, body: { expectedVersion: 2, format: 'docx', includeFields: [], previewHash: docxPreview.previewHash },
  });
  assert.equal(docx.status, 200);
  assert.match(docx.headers.get('content-type'), /wordprocessingml/);
  assert.equal(Buffer.from(await docx.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  const ics = await json(await request(`/plans/${created.id}/preview`, {
    method: 'POST', cookie, body: { expectedVersion: 2, format: 'ics', includeFields: [] },
  }), 200);
  assert.equal(ics.effective, 2);
  const staleExport = await request(`/plans/${created.id}/export`, {
    method: 'POST', cookie, body: { expectedVersion: 2, format: 'pdf', includeFields: ['notes'], previewHash: preview.previewHash },
  });
  assert.equal(staleExport.status, 409);

  const copied = await json(await request('/plans', {
    method: 'POST', cookie, key: 'plan-copy-1', body: { copyOf: created.id, expectedVersion: 2 },
  }), 200);
  assert.notEqual(copied.id, created.id);
  assert.match(copied.title, /副本）/);
  assert.deepEqual(copied.body.refs, []);
  assert.equal(copied.body.checks[0].done, false);
  assert.equal(copied.body.items[1].source, 'suggestion');

  const trashed = await json(await request(`/plans/${created.id}`, {
    method: 'PATCH', cookie, key: 'plan-trash-1', body: { expectedVersion: 2, action: 'trash' },
  }), 200);
  assert.ok(trashed.trashedAt);
  const trashedPreview = await request(`/plans/${created.id}/preview`, {
    method: 'POST', cookie, body: { expectedVersion: 2, format: 'pdf' },
  });
  assert.equal(trashedPreview.status, 409);
  const list = await json(await request('/plans?trash=1', { cookie }), 200);
  assert.ok(list.plans.some(plan => plan.id === created.id));
  const restored = await json(await request(`/plans/${created.id}`, {
    method: 'PATCH', cookie, key: 'plan-restore-1', body: { expectedVersion: 3, action: 'restore' },
  }), 200);
  assert.equal(restored.trashedAt, null);

  const denied = await request(`/plans/${created.id}`, { cookie: other });
  assert.equal(denied.status, 404);
});

test('a fresh planning question yields a draft outline even without a formal trip', async () => {
  const cookie = await login('chen-yu');
  const created = await json(await request('/sessions', { method: 'POST', cookie, key: 'plan-session-1', body: { kind: 'travel' } }), 201);
  const ref = await json(await request('/runs', {
    method: 'POST', cookie, key: 'plan-run-1',
    body: { sessionId: created.id, branchId: created.branchId, expectedHeadId: created.headId, input: '帮我规划去上海的三天出差行程' },
  }), 201);
  let snapshot;
  for (let attempt = 0; attempt < 40; attempt++) {
    snapshot = await json(await request(`/runs/${ref.runId}/snapshot`, { cookie }), 200);
    if (snapshot.status !== 'running') break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  assert.equal(snapshot.status, 'succeeded');
  const outline = snapshot.blocks.find(block => block.kind === 'plan_outline');
  assert.ok(outline, 'plan_outline block is present');
  assert.equal(outline.data.city, '上海');
  assert.ok(outline.data.checks.length >= 4);
  assert.equal(snapshot.blocks.some(block => block.kind === 'missing_information'), false);
  const saved = await json(await request('/plans', {
    method: 'POST', cookie, key: 'plan-from-outline-1',
    body: { body: { title: outline.data.title, city: outline.data.city, startDate: outline.data.startDate, endDate: outline.data.endDate, items: outline.data.items, checks: outline.data.checks, refs: [], tags: outline.data.tags } },
  }), 200);
  assert.equal(saved.body.city, '上海');
});

test('long multi-page PDF, valid OOXML DOCX tables, and RFC 5545 ICS folding/TZID export cleanly', async () => {
  const cookie = await login('chen-yu');
  const items = [];
  for (let d = 1; d <= 10; d++) {
    const dayStr = `2026-12-${String(10 + d).padStart(2, '0')}`;
    items.push(
      { id: `d${d}-a`, day: d, order: 0, title: `第${d}天长标题巡检与客户多方协同专题汇报会议（含超长连续编号_PROJECT_ALPHA_202612${10 + d}_SEGMENT）`, kind: 'meeting', startAt: `${dayStr}T09:00`, endAt: `${dayStr}T11:30`, place: `深圳市南山区高新科技生态园第${d}栋国际报告厅`, note: '包含特殊符号;逗号,反斜杠\\与换行\n第二行备注', source: 'user' },
      { id: `d${d}-b`, day: d, order: 1, title: `第${d}天跨城交通或市内接驳安排`, kind: 'transport', startAt: `${dayStr}T14:00`, endAt: `${dayStr}T15:30`, place: '深圳北站东广场综合交通枢纽', source: 'suggestion' },
      { id: `d${d}-c`, day: d, order: 2, title: `第${d}天全天酒店入住备忘（无具体时刻）`, kind: 'stay', place: '深圳南山协议商务酒店', source: 'verified' },
    );
  }
  const longBody = {
    title: '华南十日长程交付与客户巡检规划草案',
    city: '深圳',
    startDate: '2026-12-11',
    endDate: '2026-12-20',
    items,
    checks: Array.from({ length: 12 }, (_, idx) => ({ id: `chk-${idx}`, label: `出发前核对清单第 ${idx + 1} 项：身份证件、差标依据与报销单据准备`, done: idx % 2 === 0 })),
    refs: [{ versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', appliesOn: ['2026-12-11', '2026-12-12'] }],
    tags: ['长文档验证'],
  };
  const created = await json(await request('/plans', { method: 'POST', cookie, key: 'plan-long-1', body: { body: longBody } }), 200);

  // 1. Multi-page PDF with repeat header/footer and searchable Chinese text
  const pdfPrev = await json(await request(`/plans/${created.id}/preview`, {
    method: 'POST', cookie, body: { expectedVersion: 1, format: 'pdf', includeFields: ['notes'] },
  }), 200);
  const pdfRes = await request(`/plans/${created.id}/export`, {
    method: 'POST', cookie, body: { expectedVersion: 1, format: 'pdf', includeFields: ['notes'], previewHash: pdfPrev.previewHash },
  });
  assert.equal(pdfRes.status, 200);
  const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
  const extracted = await extractText(pdfBytes, { mergePages: false });
  assert.ok(extracted.totalPages >= 2, `Expected multi-page PDF, got ${extracted.totalPages}`);
  assert.ok(extracted.text.every((pageText, idx) =>
    pageText.includes('规划草稿 · 非正式行程') && pageText.includes(`第 ${idx + 1} 页 / 共 ${extracted.totalPages} 页`),
  ), 'Every PDF page carries repeat header and page footer');
  const joinedPdf = extracted.text.join('\n');
  assert.match(joinedPdf, /华南十日长程交付与客户巡检规划草案/);
  assert.match(joinedPdf, /第10天跨城交通或市内接驳安排/);

  // 2. DOCX OOXML well-formedness & editable table structure
  const docxPrev = await json(await request(`/plans/${created.id}/preview`, {
    method: 'POST', cookie, body: { expectedVersion: 1, format: 'docx', includeFields: ['notes'] },
  }), 200);
  const docxRes = await request(`/plans/${created.id}/export`, {
    method: 'POST', cookie, body: { expectedVersion: 1, format: 'docx', includeFields: ['notes'], previewHash: docxPrev.previewHash },
  });
  assert.equal(docxRes.status, 200);
  const docxBytes = new Uint8Array(await docxRes.arrayBuffer());
  const zip = unzipSync(docxBytes);
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels']) {
    assert.ok(zip[part], `Missing OOXML part: ${part}`);
    const parser = new SaxesParser({ xmlns: true });
    let parseError = null;
    parser.on('error', (err) => { parseError = err; });
    parser.write(strFromU8(zip[part])).close();
    assert.equal(parseError, null, `XML error in ${part}: ${parseError}`);
  }
  const docXml = strFromU8(zip['word/document.xml']);
  assert.equal((docXml.match(/<w:tbl>/g) ?? []).length, 10, '10 daily tables present');
  assert.match(docXml, /Heading1/);
  assert.match(docXml, /PROJECT_ALPHA_20261220_SEGMENT/);

  // 3. ICS RFC 5545 CRLF, <=75 octet line folding, TZID, all-day DTEND, and escaping
  const icsPrev = await json(await request(`/plans/${created.id}/preview`, {
    method: 'POST', cookie, body: { expectedVersion: 1, format: 'ics', includeFields: ['notes'] },
  }), 200);
  assert.equal(icsPrev.effective, 30);
  assert.equal(icsPrev.skipped, 0);
  const icsRes = await request(`/plans/${created.id}/export`, {
    method: 'POST', cookie, body: { expectedVersion: 1, format: 'ics', includeFields: ['notes'], previewHash: icsPrev.previewHash },
  });
  assert.equal(icsRes.status, 200);
  const icsText = await icsRes.text();
  assert.ok(!/(?<!\r)\n/.test(icsText), 'ICS uses strict CRLF line endings');
  const rawLines = icsText.split('\r\n').filter(Boolean);
  for (const rawLine of rawLines) {
    assert.ok(Buffer.byteLength(rawLine, 'utf8') <= 75, `ICS line exceeds 75 octets: ${rawLine}`);
  }
  const unfolded = icsText.replace(/\r\n /g, '');
  assert.match(unfolded, /TZID:Asia\/Shanghai/);
  assert.match(unfolded, /DTSTART;VALUE=DATE:20261211\r\nDTEND;VALUE=DATE:20261212/);
  assert.match(unfolded, /包含特殊符号\\;逗号\\,反斜杠\\\\与换行\\n第二行备注/);
  assert.equal((unfolded.match(/BEGIN:VEVENT/g) ?? []).length, 30);
});
