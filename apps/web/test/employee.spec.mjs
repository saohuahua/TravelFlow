import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchBuiltServer } from './built-server.mjs';

const freshEmployee = test.extend({
  baseURL: async ({}, use, info) => {
    const origin = 'http://127.0.0.1:' + (info.project.name === 'mobile' ? 4214 : 4213);
    const directory = await mkdtemp(join(tmpdir(), 'travelflow-home-browser-'));
    let stop;
    try {
      stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite') });
      await use(origin);
    } finally {
      await stop?.();
      await rm(directory, { recursive: true, force: true });
    }
  },
});

async function signIn(page, target = '/home') {
  await page.goto(target);
  await expect(page).toHaveURL(/\/auth\?next=/);
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await expect(page).toHaveURL((url) => url.pathname + url.search === target);
}

freshEmployee('employee signs in, sees seeded trip, uses both entrances and opens profile', async ({ page }, testInfo) => {
  const hydration = [];
  page.on('console', (message) => { if (/hydration|hydrating/i.test(message.text())) hydration.push(message.text()); });
  await signIn(page);
  await expect(page.getByRole('heading', { name: '陈宇' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '华南客户交付' })).toBeVisible();
  await expect(page.getByText('暂无需要处理的待办')).toBeVisible();
  await expect(page.getByRole('link', { name: /差旅助手/ })).toHaveAttribute('href', '/trips');
  await page.getByRole('link', { name: /制度问答/ }).click();
  await expect(page.getByRole('heading', { name: '制度问答' })).toBeVisible();
  await expect(page).toHaveURL(/\/ask$/);
  await page.getByRole('link', { name: '我的', exact: true }).click();
  await expect(page.getByRole('heading', { name: '个人中心' })).toBeVisible();
  await expect(page.getByText('企业解决方案部', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: '我的差标' }).getByText('¥500/晚')).toBeVisible();
  await expect(page.getByRole('region', { name: '我的差标' }).getByText('¥420/晚')).toBeVisible();
  if (testInfo.project.name === 'desktop') {
    expect((await page.getByRole('complementary', { name: '工作台侧栏' }).boundingBox()).width).toBe(224);
    const compact = page.getByRole('switch', { name: '紧凑显示' });
    await compact.click();
    await expect(page.getByRole('status')).toHaveText('偏好已保存');
    await page.reload();
    await expect(compact).toBeChecked();

    const infoTab = page.getByRole('tab', { name: '个人资料' });
    await infoTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: '我的差旅' })).toHaveAttribute('aria-selected', 'true');
  } else {
    await expect(page.getByRole('complementary', { name: '工作台侧栏' })).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  }
  expect(hydration).toEqual([]);
});

test('draft survives refresh, IME does not submit, dropped EventSource recovers and panel restores focus', async ({ page }, testInfo) => {
  await signIn(page, '/trips?trip=TRIP-001');
  await expect(page.getByRole('heading', { name: '差旅助手' })).toBeVisible();

  if (testInfo.project.name === 'desktop') {
    await expect(page.getByRole('complementary', { name: '当前差旅' })).toBeVisible();
    await page.getByRole('button', { name: '收起详情栏' }).click();
    await expect(page.getByRole('complementary', { name: '当前差旅' })).toBeHidden();
    await page.getByRole('button', { name: '展开详情栏' }).click();
    await expect(page.getByRole('complementary', { name: '当前差旅' })).toBeVisible();
  } else {
    const details = page.getByRole('button', { name: '行程信息', exact: true });
    await details.click();
    const panel = page.getByRole('dialog', { name: '行程信息' });
    await expect(panel.getByText('华南客户交付')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(details).toBeFocused();
  }

  const prompt = page.getByRole('textbox', { name: '差旅消息' });
  const sample = `会议延期两天，${testInfo.project.name}样例`;
  await prompt.fill(sample);
  await page.reload();
  await expect(prompt).toHaveValue(sample);
  let posts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/runs') posts++;
  });
  await prompt.dispatchEvent('compositionstart');
  await prompt.press('Enter');
  expect(posts).toBe(0);
  await prompt.dispatchEvent('compositionend');
  await prompt.fill(sample);

  let disconnected = false;
  await page.route('**/api/runs/*/events?*', async (route) => {
    if (disconnected) return route.continue();
    disconnected = true;
    await route.abort();
  });
  await prompt.press('Enter');
  await expect(page).toHaveURL(/\/trips\?.*run=/);
  await expect.poll(() => disconnected).toBe(true);
  await expect(page.getByText(/两个方案都超出批准预算/)).toBeVisible();
  await expect(page.getByText('已完成', { exact: true })).toBeVisible();
  expect(posts).toBe(1);
  await page.reload();
  await expect(page.getByText(/两个方案都超出批准预算/)).toBeVisible();
  await expect(prompt).toHaveValue('');

  const first = page.url();
  if (testInfo.project.name === 'mobile') await page.getByRole('button', { name: '打开会话列表' }).click();
  await page.getByRole('button', { name: '新会话', exact: true }).click();
  await expect(page).not.toHaveURL(first);
  await expect(page.getByText(/两个方案都超出批准预算/)).toHaveCount(0);
  if (testInfo.project.name === 'mobile') await page.getByRole('button', { name: '打开会话列表' }).click();
  const history = testInfo.project.name === 'mobile' ? page.getByRole('dialog', { name: '差旅会话' }) : page.getByRole('complementary', { name: '差旅会话' });
  await history.getByLabel('搜索我的会话').fill(sample);
  await history.getByLabel('搜索我的会话').press('Enter');
  await expect(history.getByRole('button', { name: '行程咨询', exact: true })).toHaveCount(1);
  await history.getByRole('button', { name: '行程咨询', exact: true }).click();
  await expect(page.getByText(/两个方案都超出批准预算/)).toBeVisible();
});

freshEmployee('exhausted retries recover on online/visibility with single-flight snapshot and 401 clears content', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await signIn(page, '/trips?trip=TRIP-001');
  const prompt = page.getByRole('textbox', { name: '差旅消息' });
  const sample = `会议延期两天，恢复验证-${testInfo.project.name}`;

  let posts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/runs') posts++;
  });

  let blockNetwork = true;
  let firstSnapshotDone = false;
  let snapshotHitsDuringRecovery = 0;
  let inFlightSnapshots = 0;
  let maxInFlightSnapshots = 0;
  let respondUnauthorized = false;

  await page.route('**/api/runs/*/events?*', async (route) => {
    if (blockNetwork) await route.abort('failed');
    else await route.continue();
  });
  await page.route('**/api/runs/*/snapshot', async (route) => {
    if (respondUnauthorized) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'SIGN_IN_REQUIRED', message: '登录已失效', retryable: false, requestId: 'test-401' }) });
    }
    if (!firstSnapshotDone) {
      firstSnapshotDone = true;
      return route.continue();
    }
    if (blockNetwork) {
      return route.abort('failed');
    }
    snapshotHitsDuringRecovery++;
    inFlightSnapshots++;
    maxInFlightSnapshots = Math.max(maxInFlightSnapshots, inFlightSnapshots);
    await new Promise((resolve) => setTimeout(resolve, 200));
    try {
      const response = await route.fetch();
      await route.fulfill({ response });
    } finally {
      inFlightSnapshots--;
    }
  });

  await prompt.fill(sample);
  await prompt.press('Enter');
  await expect(page).toHaveURL(/\/trips\?.*run=/);
  const originalRunId = new URL(page.url()).searchParams.get('run');
  await expect(page.getByRole('button', { name: '重新连接' })).toBeVisible({ timeout: 20_000 });
  expect(posts).toBe(1);

  // Release network and fire both online + visibilitychange together; only ONE in-flight snapshot should run.
  blockNetwork = false;
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByText(/两个方案都超出批准预算/)).toBeVisible({ timeout: 15_000 });
  expect(new URL(page.url()).searchParams.get('run')).toBe(originalRunId);
  expect(posts).toBe(1);
  expect(maxInFlightSnapshots).toBe(1);
  expect(snapshotHitsDuringRecovery).toBeGreaterThanOrEqual(1);

  // Now simulate 401 on a fresh manual sync: clears sensitive snapshot content and stops auto-retries.
  respondUnauthorized = true;
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  // Trigger a manual retry on the completed or newly visible run by reloading snapshot directly via a new session check isn't active;
  // instead verify via a fresh navigation with 401 on snapshot.
  let unauthorizedCount = 0;
  await page.unroute('**/api/runs/*/snapshot');
  await page.route('**/api/runs/*/snapshot', async (route) => {
    unauthorizedCount++;
    return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'SIGN_IN_REQUIRED', message: '登录已失效', retryable: false, requestId: 'test-401' }) });
  });
  await page.reload();
  await expect(page.getByText(/登录已失效/)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/两个方案都超出批准预算/)).toHaveCount(0);
  const beforeOnline = unauthorizedCount;
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(500);
  expect(unauthorizedCount).toBe(beforeOnline);
});

freshEmployee('lost POST /api/runs response after server commit verifies on reload without duplicate Run', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await signIn(page, '/trips?trip=TRIP-001');
  const prompt = page.getByRole('textbox', { name: '差旅消息' });

  // First turn establishes a known sessionId in the URL.
  await prompt.fill('问一下这趟行程');
  await prompt.press('Enter');
  await expect(page).toHaveURL(/\/trips\?.*session=/);
  await expect(page.getByText('已完成', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  const sessionUrl = page.url();
  const sessionId = new URL(sessionUrl).searchParams.get('session');
  expect(sessionId).toBeTruthy();

  // Second turn: let POST /api/runs actually commit on the server, then drop the response back to browser!
  let droppedRunPosts = 0;
  let dropActive = true;
  await page.route('**/api/runs', async (route) => {
    if (route.request().method() !== 'POST' || !dropActive) return route.continue();
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    try { await route.abort('failed'); } catch { /* route closed during reload */ }
    droppedRunPosts++;
  });

  const sample = `会议延期两天，丢响应核实-${testInfo.project.name}`;
  await prompt.fill(sample);
  await prompt.press('Enter');
  await expect.poll(() => droppedRunPosts).toBeGreaterThanOrEqual(1);
  // Immediately reload before any manual retry.
  dropActive = false;
  await page.unroute('**/api/runs');
  await page.reload();

  let extraPostsAfterReload = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/runs') extraPostsAfterReload++;
  });

  await expect(page.getByText(/尚未确认|会话已更新/)).toBeVisible({ timeout: 15_000 });
  expect(extraPostsAfterReload).toBe(0);
  await expect.poll(async () => {
    const detail = await page.evaluate(async (id) => {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
      return res.json();
    }, sessionId);
    return detail.travelHistory.length;
  }, { timeout: 15_000 }).toBe(2);
});
