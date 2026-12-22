import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { launchBuiltServer } from './built-server.mjs';

// Opt-in. Only built-in synthetic inputs may be sent to the configured providers.
const origin = 'http://127.0.0.1:4257';
const selected = process.argv.slice(2);
if (selected.some(name => !['travel', 'policy', 'receipt', 'conversation'].includes(name))) {
  throw new Error('Optional checks: travel policy receipt conversation');
}
const root = await mkdtemp(join(tmpdir(), 'travelflow-live-pilot-'));
let stop;
let cookie;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const channels = {};
async function api(path, body) {
  const post = body !== undefined;
  const form = body instanceof FormData;
  const response = await fetch(origin + path, {
    method: post ? 'POST' : 'GET',
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(post ? { origin, 'idempotency-key': randomUUID() } : {}),
      ...(post && !form ? { 'content-type': 'application/json' } : {}),
    },
    body: post ? form ? body : JSON.stringify(body) : undefined,
    redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const code = /^[A-Z0-9_]{1,80}$/.test(error.code) ? error.code : 'REQUEST_FAILED';
    throw new Error(response.status + ' ' + code);
  }
  return response;
}
async function check(label, run) {
  if (selected.length && !selected.includes(label)) return;
  const started = performance.now();
  try { channels[label] = await run(); }
  catch (error) {
    const message = /^(\d{3} [A-Z0-9_]+|POLL_TIMEOUT|FIXTURE_BROWSER)$/u.test(error.message) ? error.message : 'SMOKE_ERROR';
    channels[label] = { pass: false, error: message };
  }
  channels[label].ms = Math.round(performance.now() - started);
}
async function poll(path, find, timeoutMs) {
  const stopAt = Date.now() + timeoutMs;
  do {
    const result = find(await (await api(path)).json());
    if (result) return result;
    await delay(300);
  } while (Date.now() < stopAt);
  throw new Error('POLL_TIMEOUT');
}
async function run(kind, input) {
  const session = await (await api('/api/sessions', {
    kind, ...(kind === 'travel' ? { tripId: 'TRIP-001' } : {}),
  })).json();
  const started = await (await api('/api/runs', {
    kind, sessionId: session.id, branchId: session.branchId, expectedHeadId: session.headId, input,
  })).json();
  return poll('/api/runs/' + started.runId + '/snapshot',
    state => ['succeeded', 'failed', 'interrupted', 'cancelled'].includes(state.status) && state, 65000);
}
async function syntheticReceipt() {
  let browser;
  try {
    browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
    const page = await browser.newPage({viewport: {width: 680, height: 380}});
    await page.setContent('<main style="padding:28px;font:26px Arial"><h2>HOTEL INVOICE</h2><p>TEST SAMPLE ONLY</p><p>Service date: 2026-12-01</p><p>Total: CNY 450.00</p><p>Invoice number: PILOT-H001</p></main>');
    return await page.screenshot();
  } catch { throw new Error('FIXTURE_BROWSER'); }
  finally { await browser?.close(); }
}
try {
  stop = await launchBuiltServer(origin, {
    NUXT_DEMO_DATABASE: join(root, 'demo.sqlite'), NUXT_DEMO_ATTACHMENTS: join(root, 'attachments'),
    NUXT_DEMO_ORIGIN: origin, NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'false',
    NUXT_DEMO_SHOWCASE: 'false', NUXT_PROBE_ENABLED: 'false',
    NUXT_TRIP_MODE: 'live', NUXT_POLICY_MODE: 'live', NUXT_RECEIPT_MODE: 'live',
  });
  const response = await api('/api/auth/demo', {accountId: 'chen-yu'});
  cookie = response.headers.getSetCookie().find(value => value.startsWith('travelflow_session='))?.split(';', 1)[0];
  if (!cookie) throw new Error('Missing session cookie');
  await Promise.all([
    check('travel', async () => {
      const state = await run('travel', '会议延期两天，帮我比较行程方案');
      const totalsFen = state.blocks.find(block => block.kind === 'scenario_compare')?.data.scenarios.map(row => row.totalFen);
      return { pass: state.mode === 'live' && state.status === 'succeeded'
        && totalsFen?.join(',') === '380000,346000' && !state.approvals.length,
      status: state.status, mode: state.mode, errorCode: state.errorCode, totalsFen,
      tools: state.toolCalls?.map(call => call.name), approvals: state.approvals.length };
    }),
    ...(selected.includes('conversation') ? [check('conversation', async () => {
      const session = await (await api('/api/sessions', { kind: 'travel' })).json();
      const samples = [
        '帮我写一条会议延期通知。会议安排调整，地点照旧，新日期稍后确认。',
        '短一点，改成英文。',
      ];
      const turns = [];
      let assistant = '';
      for (const input of samples) {
        const current = await (await api('/api/sessions/' + session.id)).json();
        const ref = await (await api('/api/runs', {
          sessionId: session.id, branchId: session.branchId, expectedHeadId: current.headId, input,
        })).json();
        const events = api(ref.eventsUrl + '?after=0');
        const snapshot = await poll(ref.snapshotUrl,
          state => ['succeeded', 'failed', 'interrupted', 'cancelled'].includes(state.status) && state, 20_000);
        const wire = await (await events).text();
        const deltas = [...wire.matchAll(/^data: (.+)$/gm)].map(match => JSON.parse(match[1])).filter(event => event.type === 'message.delta');
        assistant = snapshot.messages.findLast(message => message.role === 'assistant')?.text ?? '';
        turns.push({ status: snapshot.status, errorCode: snapshot.errorCode, mode: snapshot.mode,
          toolCalls: snapshot.toolCalls?.length ?? 0, blocks: snapshot.blocks.length, deltas: deltas.length });
      }
      const detail = await (await api('/api/sessions/' + session.id)).json();
      const englishRevision = /meeting/i.test(assistant) && /postpon|reschedul|chang/i.test(assistant);
      return { pass: englishRevision && !detail.tripId && turns.every(turn =>
        turn.status === 'succeeded' && turn.mode === 'live' && !turn.toolCalls && !turn.blocks && turn.deltas > 0),
      englishRevision, boundTrip: Boolean(detail.tripId), turns };
    })] : []),
    check('policy', async () => {
      const state = await run('policy', '报销要交哪些凭证？');
      const evidence = state.blocks.find(block => block.kind === 'policy_evidence')?.data;
      const refs = evidence?.refs.map(ref => ref.anchorId);
      const stages = state.retrievalStages?.filter(stage => ['vector','rerank'].includes(stage.stage))
        .map(({stage, count, errorCode, usage}) => ({stage, count, errorCode, usage})) ?? [];
      return { pass: state.status === 'succeeded' && evidence?.level === 'supported' && refs?.includes('invoice-v1:sec-1')
        && ['vector','rerank'].every(name => stages.some(stage => stage.stage === name && !stage.errorCode && stage.count > 0)),
      status: state.status, mode: state.mode, level: evidence?.level, refs, stages };
    }),
    check('receipt', async () => {
      const bytes = await syntheticReceipt();
      const path = '/api/trips/TRIP-001/attachments';
      const form = new FormData();
      form.append('files', new Blob([bytes], {type: 'image/png'}), 'synthetic-hotel-invoice.png');
      const added = (await (await api(path, form)).json()).items[0];
      const item = await poll(path, data => data.items.find(row => row.id === added.id && row.status !== 'processing'), 16000);
      const original = await api(path + '/' + added.id);
      const originalMatches = hash(Buffer.from(await original.arrayBuffer())) === hash(bytes);
      const fields = item.fact;
      const areas = Object.keys(fields?.locations ?? {});
      return { pass: item.source?.mode === 'live' && !item.errorCode && originalMatches
        && fields?.kind === 'hotel_invoice' && fields.amountFen === 45000 && fields.serviceDate === '2026-12-01'
        && fields.documentRef === 'PILOT-H001' && areas.includes('amountFen'),
      status: item.status, source: item.source, errorCode: item.errorCode, originalMatches,
      fields: fields && { kind: fields.kind, amountFen: fields.amountFen, serviceDate: fields.serviceDate,
        referenceMatches: fields.documentRef === 'PILOT-H001', areas } };
    }),
  ]);
  console.log(JSON.stringify(channels, null, 2));
  if (Object.values(channels).some(result => !result.pass)) process.exitCode = 1;
} finally {
  await stop?.();
  await rm(root, {recursive: true, force: true});
}
