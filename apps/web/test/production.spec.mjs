import { expect, test } from '@playwright/test';

test('built Nitro serves HTML and a Mock API', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'TravelFlow' })).toBeVisible();
  const response = await request.get('/api/health');
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ status: 'ok', mode: 'mock' });
});

test('same-origin EventSource rejects unauthenticated requests and resumes after disconnect', async ({ page, request }) => {
  expect((await request.get('/api/_probe/events')).status()).toBe(401);
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const session = await fetch('/api/_probe/session', { method: 'POST' });
    if (!session.ok) throw new Error(`Session failed: ${session.status}`);
    return await new Promise((resolve, reject) => {
      const source = new EventSource('/api/_probe/events');
      const received = [];
      const timer = setTimeout(() => {
        source.close();
        reject(new Error('EventSource did not reconnect'));
      }, 6000);
      source.addEventListener('probe', (event) => {
        received.push({ id: event.lastEventId, ...JSON.parse(event.data) });
        if (received.length === 2) {
          source.close();
          clearTimeout(timer);
          resolve(received);
        }
      });
    });
  });
  expect(result).toEqual([
    { id: '1', mode: 'mock', resumedAfter: 0 },
    { id: '2', mode: 'mock', resumedAfter: 1 },
  ]);
  expect((await page.context().cookies()).find(({ name }) => name === 'travelflow_probe')?.httpOnly).toBe(true);
});
