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
  await expect(page.getByRole('heading', { name: '陈宇，欢迎回来' })).toBeVisible();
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
