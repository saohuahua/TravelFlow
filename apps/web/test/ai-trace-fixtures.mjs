export async function demoTraceRuns(origin, cookie, privateMarker = 'XC-1792') {
  const suffix = privateMarker ? '，内部秘密 ' + privateMarker : '';
  async function post(path, key, body) {
    const response = await fetch(origin + path, { method: 'POST', headers: {
      cookie, origin, 'content-type': 'application/json', 'idempotency-key': key,
    }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(path + ' ' + response.status);
    return response.json();
  }

  async function waitForRun(runId, revision) {
    for (let i = 0; i < 50; i++) {
      const state = await (await fetch(origin + '/api/runs/' + runId + '/snapshot', { headers: { cookie } })).json();
      if (state.status === 'succeeded' && state.revision >= revision) return;
      if (state.status === 'failed') throw new Error('Fixture Run failed');
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw new Error('Fixture Run timed out');
  }

  async function execute(kind, input) {
    const session = await post('/api/sessions', 'trace-session-' + kind, { kind, ...(kind === 'travel' ? { tripId: 'TRIP-001' } : {}) });
    const run = await post('/api/runs', 'trace-run-' + kind, {
      kind, sessionId: session.id, branchId: session.branchId, expectedHeadId: session.headId, input,
    });
    await waitForRun(run.runId, 1);
    return run.runId;
  }
  const [trip, policy] = await Promise.all([
    execute('travel', '会议延期两天' + suffix),
    execute('policy', '报销要交哪些凭证' + suffix),
  ]);
  await post('/api/runs/' + trip + '/steering', 'trace-steer', {
    expectedRevision: 1, intent: { kind: 'hotel_quote', scenario: 'A', nightFen: 52000 },
  });
  await waitForRun(trip, 2);
  const body = new FormData();
  const sample = privateMarker ? '内部票据敏感内容 ' + privateMarker : '住宿发票｜深圳｜2026-12-01｜¥450';
  const name = privateMarker ? '内部原件 ' + privateMarker + '.txt' : '住宿发票示例.txt';
  body.append('files', new Blob([sample], { type: 'text/plain' }), name);
  const receipt = await fetch(origin + '/api/trips/TRIP-001/attachments', { method: 'POST', headers: {
    origin, cookie, 'idempotency-key': 'trace-receipt',
  }, body });
  if (!receipt.ok) throw new Error('Fixture receipt ' + receipt.status);
  const attachment = (await receipt.json()).items[0];
  await post('/api/trips/TRIP-001/attachments/' + attachment.id + '/retry', 'trace-retry', { expectedAttempt: 1 });
  return { trip, policy };
}
