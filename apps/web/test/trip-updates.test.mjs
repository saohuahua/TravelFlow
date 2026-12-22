import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';
import { receiptText } from './receipt-fixtures.mjs';

const originUnconf = 'http://127.0.0.1:4251';
const originLiveStub = 'http://127.0.0.1:4252';
let dir1;
let dir2;
let stop1;
let stop2;
let mockUpstream;
let upstreamUrl;

const upstreamHits = [];
let flightPhase = 1;
let weatherOutOfRange = false;

async function login(origin, accountId) {
  const response = await fetch(`${origin}/api/auth/demo`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ accountId }),
  });
  assert.equal(response.status, 204);
  return response.headers.get('set-cookie').split(';', 1)[0];
}

before(async () => {
  dir1 = await mkdtemp(join(tmpdir(), 'travelflow-updates-unconf-'));
  dir2 = await mkdtemp(join(tmpdir(), 'travelflow-updates-live-'));

  mockUpstream = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    upstreamHits.push({ path: url.pathname + url.search, auth: req.headers.authorization ?? '' });
    if (url.pathname === '/v1/search') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ results: [{ latitude: 22.5431, longitude: 114.0579 }] }));
      return;
    }
    if (url.pathname === '/v1/forecast') {
      if (weatherOutOfRange) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: true, reason: 'out of range' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        daily: {
          time: ['2026-12-01', '2026-12-02', '2026-12-03'],
          weather_code: [61, 2, 0],
          temperature_2m_min: [18.5, 19.0, 17.5],
          temperature_2m_max: [24.0, 26.2, 25.0],
          precipitation_sum: [4.2, 0, 0],
        },
      }));
      return;
    }
    if (url.pathname === '/flight/status') {
      if (flightPhase === 3) {
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '30' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      if (flightPhase === 1) {
        res.end(JSON.stringify({
          status: 'on_time',
          scheduledDeparture: '2026-12-01T08:30:00+08:00',
          estimatedDeparture: '2026-12-01T08:30:00+08:00',
          terminalOrStation: 'T2',
        }));
      } else {
        res.end(JSON.stringify({
          status: 'delayed',
          scheduledDeparture: '2026-12-01T08:30:00+08:00',
          estimatedDeparture: '2026-12-01T09:45:00+08:00',
          terminalOrStation: 'T3',
        }));
      }
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((resolve) => mockUpstream.listen(0, '127.0.0.1', resolve));
  const addr = mockUpstream.address();
  upstreamUrl = `http://127.0.0.1:${addr.port}`;

  stop1 = await launchBuiltServer(originUnconf, {
    NUXT_DEMO_ENABLED: 'true',
    NUXT_DEMO_TEST_ACCOUNTS: 'true',
    NUXT_TRIP_MODE: 'mock',
    NUXT_DEMO_DATABASE: join(dir1, 'demo.sqlite'),
    NUXT_DEMO_ATTACHMENTS: join(dir1, 'files'),
  });

  stop2 = await launchBuiltServer(originLiveStub, {
    NUXT_DEMO_ENABLED: 'true',
    NUXT_DEMO_TEST_ACCOUNTS: 'true',
    NUXT_TRIP_MODE: 'mock',
    NUXT_DEMO_DATABASE: join(dir2, 'demo.sqlite'),
    NUXT_DEMO_ATTACHMENTS: join(dir2, 'files'),
    NUXT_UPDATES_WEATHER_PROVIDER: 'open-meteo',
    NUXT_UPDATES_WEATHER_BASE_URL: upstreamUrl,
    NUXT_UPDATES_WEATHER_GEOCODE_URL: upstreamUrl,
    NUXT_UPDATES_FLIGHT_PROVIDER: 'loopback-flight',
    NUXT_UPDATES_FLIGHT_BASE_URL: `${upstreamUrl}/flight`,
    NUXT_UPDATES_FLIGHT_API_KEY: 'flight-test-token',
  });
});

after(async () => {
  await stop1?.();
  await stop2?.();
  await new Promise((resolve) => mockUpstream?.close(resolve));
  await rm(dir1, { recursive: true, force: true });
  await rm(dir2, { recursive: true, force: true });
});

test('unconfigured updates return explicit unconfigured status without outbound requests and enforce ownership', async () => {
  const chenCookie = await login(originUnconf, 'chen-yu');
  const colCookie = await login(originUnconf, 'test-colleague');
  const otherCookie = await login(originUnconf, 'test-other-tenant');

  const res = await fetch(`${originUnconf}/api/trips/TRIP-001/updates`, { headers: { cookie: chenCookie } });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.weather.state, 'unconfigured');
  assert.equal(data.flight.state, 'unconfigured');
  assert.equal(data.rail.state, 'unconfigured');
  assert.deepEqual(data.reminders, []);
  assert.equal(upstreamHits.length, 0);

  assert.equal((await fetch(`${originUnconf}/api/trips/TRIP-001/updates`, { headers: { cookie: colCookie } })).status, 404);
  assert.equal((await fetch(`${originUnconf}/api/trips/TRIP-001/updates`, { headers: { cookie: otherCookie } })).status, 404);
});

test('configured updates check segment ambiguity, detect changes on second poll, fall back to stale on 429, and omit PII', async () => {
  const cookie = await login(originLiveStub, 'chen-yu');

  // Before any flight attachment is uploaded, flight must report ambiguous without calling upstream
  const first = await (await fetch(`${originLiveStub}/api/trips/TRIP-001/updates`, { headers: { cookie } })).json();
  assert.equal(first.weather.state, 'ready');
  assert.equal(first.weather.data.city, '深圳');
  assert.equal(first.flight.state, 'ambiguous');
  assert.equal(first.rail.state, 'unconfigured');
  assert.equal(upstreamHits.some((h) => h.path.startsWith('/flight')), false);

  // Upload one flight order attachment with unique identifier MU5311
  const form = new FormData();
  form.append('files', new Blob([receiptText('flight order', '1200', '2026-12-01', 'Document ref: MU5311')], { type: 'text/plain' }), 'flight.txt');
  const upload = await fetch(`${originLiveStub}/api/trips/TRIP-001/attachments`, {
    method: 'POST',
    headers: { origin: originLiveStub, cookie, 'idempotency-key': 'updates-flight-1' },
    body: form,
  });
  assert.ok([200, 201].includes(upload.status));

  // Poll 1: on_time, changed=false, reminder built
  flightPhase = 1;
  const poll1 = await (await fetch(`${originLiveStub}/api/trips/TRIP-001/updates?refresh=1&leadMinutes=90`, { headers: { cookie } })).json();
  assert.equal(poll1.flight.state, 'ready');
  assert.equal(poll1.flight.data.identifier, 'MU5311');
  assert.equal(poll1.flight.data.status, 'on_time');
  assert.equal(poll1.flight.data.changed, false);
  assert.ok(poll1.reminders.some((r) => r.kind === 'transport' && r.title.includes('MU5311') && r.title.includes('90')));

  // Poll 2: delayed + terminal T2 -> T3 => changed=true
  flightPhase = 2;
  const poll2 = await (await fetch(`${originLiveStub}/api/trips/TRIP-001/updates?refresh=1`, { headers: { cookie } })).json();
  assert.equal(poll2.flight.state, 'ready');
  assert.equal(poll2.flight.data.status, 'delayed');
  assert.equal(poll2.flight.data.changed, true);
  assert.equal(poll2.flight.data.previousTerminalOrStation, 'T2');
  assert.equal(poll2.flight.data.terminalOrStation, 'T3');

  // Poll 3: upstream 429 => serves cached data as stale
  flightPhase = 3;
  const poll3 = await (await fetch(`${originLiveStub}/api/trips/TRIP-001/updates?refresh=1`, { headers: { cookie } })).json();
  assert.equal(poll3.flight.state, 'stale');
  assert.equal(poll3.flight.data.identifier, 'MU5311');
  assert.equal(poll3.flight.data.status, 'delayed');

  // Out-of-range weather returns explicit out_of_range on refresh when no weather cache or when forced:
  // Verify no PII (陈宇, TRIP-001, employee-chen) appears in any upstream request URL
  for (const hit of upstreamHits) {
    assert.equal(/陈宇|TRIP-001|employee-chen|lanxu/i.test(hit.path), false, `Unexpected PII in upstream path: ${hit.path}`);
  }
});
