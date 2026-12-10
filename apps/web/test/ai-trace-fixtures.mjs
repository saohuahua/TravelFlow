export async function demoTraceRuns(origin, cookie) {
  async function post(path, key, body) {
    const response = await fetch(origin + path, { method: 'POST', headers: {
      cookie, origin, 'content-type': 'application/json', 'idempotency-key': key,
    }, body: JSON.stringify(body) });
    if (response.status !== 201 && response.status !== 202) throw new Error(path + ' ' + response.status);
    return response.json();
  }

  async function execute(kind, input) {
    const session = await post('/api/sessions', 'trace-session-' + kind, { kind, ...(kind === 'travel' ? { tripId: 'TRIP-001' } : {}) });
    const run = await post('/api/runs', 'trace-run-' + kind, {
      kind, sessionId: session.id, branchId: session.branchId, expectedHeadId: session.headId, input,
    });
    for (let i = 0; i < 50; i++) {
      const state = await (await fetch(origin + run.snapshotUrl, { headers: { cookie } })).json();
      if (state.status === 'succeeded') return run.runId;
      if (state.status === 'failed') throw new Error('Fixture Run failed');
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw new Error('Fixture Run timed out');
  }
  const [trip, policy] = await Promise.all([
    execute('travel', '会议延期两天，内部秘密 XC-1792'),
    execute('policy', '报销要交哪些凭证，内部秘密 XC-1792'),
  ]);
  const body = new FormData();
  body.append('files', new Blob(['内部票据敏感内容 XC-1792'], { type: 'text/plain' }), '内部原件 XC-1792.txt');
  const receipt = await fetch(origin + '/api/trips/TRIP-001/attachments', { method: 'POST', headers: {
    origin, cookie, 'idempotency-key': 'trace-receipt',
  }, body });
  if (!receipt.ok) throw new Error('Fixture receipt ' + receipt.status);
  return { trip, policy };
}
