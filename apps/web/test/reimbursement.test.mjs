import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';
import { eightReceipts, receiptsForm, receiptText } from './receipt-fixtures.mjs';

test('six reimbursement states preserve frozen snapshots, scoped originals and a single approval effect', async () => {
  const origin = 'http://127.0.0.1:4197';
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-reimbursement-test-'));
  const database = join(directory, 'demo.sqlite');
  const trip = '/api/trips/TRIP-001';
  const start = () => launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_DEMO_DATABASE: database });
  let stop;
  async function request(path, cookie, options = {}) {
    return fetch(origin + path, { ...options, headers: { origin, ...(cookie ? { cookie } : {}), ...options.headers } });
  }
  async function login(accountId) {
    const response = await request('/api/auth/demo', '', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId }) });
    assert.equal(response.status, 204);
    return response.headers.get('set-cookie').split(';', 1)[0];
  }
  const write = (path, cookie, key, body, method = 'POST') => request(path, cookie, { method, body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'idempotency-key': key } });
  async function body(response, status = 200) {
    const value = await response.json();
    assert.equal(response.status, status, JSON.stringify(value));
    return value;
  }
  try {
    stop = await start();
    const employee = await login('chen-yu');
    const finance = await login('test-finance');
    const colleague = await login('test-colleague');
    const tenant = await login('test-other-tenant');
    const upload = (files, key) => request(trip + '/attachments', employee, { method: 'POST',
      headers: { 'idempotency-key': key }, body: receiptsForm(files) });
    const refresh = async () => body(await request(trip + '/receipt-precheck', employee));
    const ownCase = async () => body(await request(trip + '/reimbursements', employee));
    const action = (cookie, claim, kind, extra = {}) => write('/api/actions', cookie, kind + claim.version,
      { kind, caseId: claim.id, expectedVersion: claim.version, ...extra });
    const resolve = (cookie, record, key) => write(`/api/actions/${record.actionId}/resolve`, cookie, key,
      { decision: 'approve', payloadHash: record.payloadHash });
    async function confirm(precheck, category) {
      const event = precheck.events.find((item) => item.category === category);
      return body(await write(trip + '/evidence-links', employee, `confirm-${category}-${precheck.version}`,
        { expectedVersion: precheck.version, change: { kind: 'confirm', eventId: event.id } }, 'PATCH'));
    }

    await body(await upload(eightReceipts(), 'initial'), 201);
    const precheck = await confirm(await confirm(await refresh(), 'hotel'), 'taxi');
    const draft = await body(await write(trip + '/reimbursements', employee, 'new-draft', { expectedEvidenceVersion: precheck.version }), 201);
    assert.equal(draft.status, 'draft');
    assert.equal(draft.snapshot.precheck.totalFen, 96000);
    const financeUrl = `/api/finance/cases/${draft.id}`;
    assert.equal((await request(financeUrl, finance)).status, 404);
    assert.equal((await action(finance, draft, 'reimbursement.approve')).status, 404);
    const superseded = await body(await action(employee, draft, 'reimbursement.submit'), 201);
    const orphan = precheck.unlinked[0].attachmentId;
    const adjusted = await body(await write(trip + '/evidence-links', employee, 'mark-orphan', { expectedVersion: precheck.version,
      change: { kind: 'link', attachmentId: orphan, eventId: null } }, 'PATCH'));
    assert.equal((await resolve(employee, superseded, 'obsolete-submit')).status, 409);
    const refreshed = await body(await write(trip + '/reimbursements', employee, 'refresh-draft',
      { expectedVersion: draft.version, expectedEvidenceVersion: adjusted.version }), 201);
    const submit = await body(await action(employee, refreshed, 'reimbursement.submit'), 201);
    await body(await resolve(employee, submit, 'submit'));
    assert.equal((await ownCase()).status, 'submitted');
    assert.equal((await action(finance, await ownCase(), 'reimbursement.approve')).status, 409);
    assert.equal((await request(financeUrl, colleague)).status, 403);
    assert.equal((await request(financeUrl, tenant)).status, 403);
    {
      using setup = new DatabaseSync(database);
      setup.prepare(`INSERT INTO demo_people (tenant_id, actor_id, account_id, organization, name, department, level, role)
        VALUES ('lanxu', 'finance-receipts-unassigned', 'test-receipts-unassigned', '澜序科技', '未授权财务', '财务部', 'P5', 'finance')`).run();
    }
    const unassigned = await login('test-receipts-unassigned');
    assert.deepEqual(await body(await request('/api/finance/reimbursements', unassigned)), []);
    assert.equal((await request(financeUrl, unassigned)).status, 404);
    assert.equal((await request(`${financeUrl}/attachments/${precheck.attachments[0].id}`, unassigned)).status, 404);
    assert.equal((await request(`${trip}/attachments/${precheck.attachments[0].id}`, finance)).status, 403);
    assert.equal((await request(`${financeUrl}/attachments/${precheck.attachments[0].id}`, finance)).status, 200);
    const policy = precheck.policy.flatMap(({ sources }) => sources).find(({ versionId }) => versionId === 'hotel-v3');
    const anchor = `${financeUrl}/policy?${new URLSearchParams({ version: policy.versionId, anchor: policy.anchorId })}`;
    assert.equal((await body(await request(anchor, finance))).section.cell.amountFen, 50000);
    assert.equal((await request(anchor, unassigned)).status, 404);
    assert.equal((await request(`${financeUrl}/policy?version=hotel-v2&anchor=unrelated`, finance)).status, 404);
    assert.equal((await upload(eightReceipts().slice(0, 1), 'locked-edit')).status, 409);
    const claim = await body(await action(finance, await ownCase(), 'reimbursement.claim'), 201);
    await body(await resolve(finance, claim, 'claim'));
    const review = await ownCase();
    assert.equal(review.status, 'in_review');
    assert.equal((await action(finance, review, 'reimbursement.approve', { reason: 'test' })).status, 422);
    const returned = await body(await action(finance, review, 'reimbursement.return',
      { reason: '请补交机票行程单', missingItems: ['flight_itinerary'] }), 201);
    await body(await resolve(finance, returned, 'return'));
    assert.equal((await ownCase()).status, 'returned');
    await stop();
    stop = await start();
    const supplement = { name: 'itinerary.txt', mimeType: 'text/plain', buffer: Buffer.from(
      receiptText('flight itinerary', '1200', '2026-12-02', 'Order: AIR-1\nDocument ref: IT-1\nRoute: Shanghai-Shenzhen')) };
    await body(await upload([supplement], 'supplement'), 201);
    const completed = await confirm(await refresh(), 'flight');
    const retry = await body(await action(employee, await ownCase(), 'reimbursement.resubmit', { expectedEvidenceVersion: completed.version }), 201);
    await body(await resolve(employee, retry, 'resubmit'));
    const again = await ownCase();
    assert.equal(again.status, 'resubmitted');
    assert.equal(again.snapshot.number, 3);
    assert.equal(again.snapshot.precheck.totalFen, 251000);
    assert.equal(again.previousSnapshot.precheck.totalFen, 96000);
    const reviewAgain = await body(await action(finance, again, 'reimbursement.claim'), 201);
    await body(await resolve(finance, reviewAgain, 'review-again'));
    const approve = await body(await action(finance, await ownCase(), 'reimbursement.approve', { reason: '已核对改签回执' }), 201);
    const results = await Promise.all([resolve(finance, approve, 'approve-a'), resolve(finance, approve, 'approve-b')]);
    const receipts = await Promise.all(results.map((response) => body(response)));
    assert.deepEqual(receipts[0], receipts[1]);
    assert.equal((await ownCase()).status, 'approved');
    const notices = async cookie => (await body(await request('/api/home',cookie))).notices;
    assert.equal((await notices(employee)).filter(n => n.kind === 'claim_approved').length,1);
    assert.deepEqual(await notices(colleague),[]);
    assert.deepEqual(await notices(tenant),[]);
    using db = new DatabaseSync(database, { readOnly: true });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM demo_reimbursement_expenses').get().count, 3);
    assert.equal(db.prepare('SELECT SUM(amount_fen) AS total FROM demo_reimbursement_expenses').get().total, 251000);
    const after = await refresh();
    assert.equal(after.totalFen, 0);
    assert.equal(after.warnings.filter(({ code }) => code === 'historical_duplicate').length, 3);
  } finally {
    try { await stop?.(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
});
