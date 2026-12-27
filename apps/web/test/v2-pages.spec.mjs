import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchBuiltServer } from './built-server.mjs';

test('V2 core pages smoke flow and 320/390/1440 zero horizontal overflow', async ({ page }, info) => {
  test.setTimeout(90_000);
  const mobile = info.project.name === 'mobile';
  const origin = `http://127.0.0.1:${mobile ? 4232 : 4231}`;
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-v2-e2e-'));
  let stop;
  const assertNoOverflow = async (label) => {
    const width = page.viewportSize().width;
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, `overflow on ${label} at ${width}px`).toBeLessThanOrEqual(width + 1);
  };
  try {
    stop = await launchBuiltServer(origin, {
      NUXT_DEMO_ENABLED: 'true',
      NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_DEMO_SHOWCASE: 'true',
      NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite'),
    });

    // 1. Employee login -> /home (Trip Passport + QR invoice card + close banner + cold-start)
    await page.goto(`${origin}/home`);
    await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole('article', { name: '行程通票主卡' })).toBeVisible();
    await expect(page.getByRole('region', { name: '企业开票抬头卡' })).toBeVisible();
    await assertNoOverflow('/home');
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 844 });
      await assertNoOverflow('/home@320');
      await page.setViewportSize({ width: 390, height: 844 });
    }

    // 2. /tools?tool=wallet: paste bill text -> unassigned -> assign to TRIP-001 (never auto-posted)
    await page.goto(`${origin}/tools?trip=TRIP-001&tool=wallet`);
    const walletPanel = page.getByRole('dialog', { name: '票夹与重复检查' });
    await expect(walletPanel.getByText('添加票据')).toBeVisible();
    await walletPanel.getByRole('button', { name: '粘贴账单' }).click();
    await walletPanel.locator('textarea').fill('2026-12-02 滴滴出行 -45.00 微信支付 单号 TXN998877');
    await walletPanel.getByRole('button', { name: '识别账单' }).click();
    await expect(walletPanel.getByText('已识别 1 笔支付账单')).toBeVisible();
    await expect(walletPanel.getByText('待归属').first()).toBeVisible();
    await walletPanel.getByRole('button', { name: '归入推荐行程' }).first().click();
    await expect(walletPanel.getByText('已将 1 项归入行程')).toBeVisible();
    await assertNoOverflow('/tools?tool=wallet');
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 844 });
      await assertNoOverflow('/tools?tool=wallet@320');
      await page.setViewportSize({ width: 390, height: 844 });
    }

    // 3. Employee direct access to /settings -> 403 / readonly alert
    await page.goto(`${origin}/settings`);
    await expect(page.getByText(/当前账号没有配置权限/)).toBeVisible();
    await assertNoOverflow('/settings(employee)');

    // 4. /approvals tabs switch with zero errors
    await page.goto(`${origin}/approvals`);
    await expect(page.getByRole('heading', { name: '审批中心' })).toBeVisible();
    await page.getByRole('tab', { name: /我发起的/ }).click();
    await page.getByRole('tab', { name: /已办/ }).click();
    await page.getByRole('tab', { name: /待我审批/ }).click();
    await assertNoOverflow('/approvals');
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 844 });
      await assertNoOverflow('/approvals@320');
      await page.setViewportSize({ width: 390, height: 844 });
    }

    // 5. Finance login -> /settings save & persist -> /finance analytics + duplicates + export CSV/XLSX
    await page.goto(`${origin}/auth?next=/settings`);
    await page.getByRole('button', { name: '以 财务测试账号 登录演示' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    const closeInput = page.getByLabel(/月度关账日/);
    await closeInput.fill('20');
    await page.getByRole('button', { name: '保存并发布配置' }).click();
    await expect(page.getByText(/配置已保存至版本 v2/)).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/月度关账日/)).toHaveValue('20');

    await page.goto(`${origin}/finance`);
    await expect(page.getByRole('region', { name: '报销审核队列' })).toBeVisible();
    await expect(page.getByRole('region', { name: '疑似重复票据并排举证' })).toBeVisible();
    await page.getByRole('tab', { name: '费用分析' }).click();
    await expect(page.getByRole('region', { name: '财务运营与退单看板' })).toBeVisible();
    await page.getByRole('tab', { name: '单据审核' }).click();
    await assertNoOverflow('/finance');
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 844 });
      await assertNoOverflow('/finance@320');
      await page.setViewportSize({ width: 390, height: 844 });
    }

    // Verify CSV and XLSX export endpoints return real payloads
    const csvCheck = await page.evaluate(async () => {
      const res = await fetch('/api/finance/export', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ format: 'csv' }),
      });
      const text = await res.text();
      return { status: res.status, ct: res.headers.get('content-type') || '', hasBomOrHeader: text.includes('报销单号') };
    });
    expect(csvCheck.status).toBe(200);
    expect(csvCheck.ct).toContain('text/csv');
    expect(csvCheck.hasBomOrHeader).toBe(true);

    const xlsxCheck = await page.evaluate(async () => {
      const res = await fetch('/api/finance/export', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ format: 'xlsx' }),
      });
      const buf = new Uint8Array(await res.arrayBuffer());
      return { status: res.status, zipMagic: buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04 };
    });
    expect(xlsxCheck.status).toBe(200);
    expect(xlsxCheck.zipMagic).toBe(true);

    // 6. AI Console: Live vs Mock strictly separated + holdout hard-blocked
    await page.goto(`${origin}/auth?next=/ai?tab=eval`);
    await page.getByRole('button', { name: '以 AI 工程管理员 登录演示' }).click();
    await expect(page.getByRole('region', { name: '近 7 日通道健康度' })).toBeVisible();
    await expect(page.getByText('Live 真实调用通道')).toBeVisible();
    await expect(page.getByText('Mock 评测运行')).toBeVisible();
    await expect(page.getByRole('region', { name: '脱敏 Eval 回归候选箱' })).toBeVisible();
    const holdoutBlock = await page.evaluate(async () => {
      const res = await fetch('/api/ai/eval/candidates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sourceKind: 'vlm_correction',
          sourceId: 'probe-1',
          split: 'holdout',
          summaryRedacted: 'test',
          expectedAssertion: 'test',
        }),
      });
      return { status: res.status, body: await res.json() };
    });
    expect(holdoutBlock.status).toBe(403);
    expect(holdoutBlock.body.code).toBe('HOLDOUT_IMMUTABLE');
  } finally {
    await stop?.();
    await rm(directory, { recursive: true, force: true });
  }
});
