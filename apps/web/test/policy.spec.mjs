import { expect, test } from '@playwright/test';

test('knowledge lookup indexes a new document from the upload and links its original', async ({ page }) => {
  await page.goto('/policies');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await page.getByRole('tab', { name: '知识文档' }).click();
  const knowledge = page.getByRole('region', { name: '知识文档', exact: true });
  const name = '手册-' + test.info().project.name + '.md';
  const marker = 'shuttleproof' + crypto.randomUUID().slice(0, 8);
  await knowledge.getByLabel('选择文件').setInputFiles({
    name, mimeType: 'text/markdown', buffer: Buffer.from('# 夜间接驳\n\n结算时提交凭据 ' + marker + '。'),
  });
  await knowledge.getByRole('button', { name: '上传并索引' }).click();
  await expect(knowledge.getByText('已收录并索引 ' + name)).toBeVisible();
  await knowledge.getByRole('searchbox', { name: '搜索问题' }).fill(marker);
  await knowledge.getByRole('button', { name: '查找依据' }).click();
  const evidence = knowledge.getByRole('region', { name: '命中的正文' });
  await expect(evidence.getByRole('heading', { name: name + ' · 夜间接驳 · 第 3 行' })).toBeVisible();
  await expect(evidence.getByText(marker, { exact: false })).toBeVisible();
  await expect(evidence.getByRole('link', { name: '下载原件 · ' + name })).toHaveAttribute('href', /\/api\/knowledge\/[\da-f-]+$/);
  await page.reload();
  await expect(knowledge.getByRole('region', { name: '已导入的文档' }).getByText(name)).toBeVisible();
  await page.getByRole('tab', { name: '标准矩阵与试算' }).click();
  await expect(page).toHaveURL(/\/policies$/);
  await expect(page.getByRole('region', { name: '住宿与费用标准矩阵' })).toBeVisible();
});

test('policy question opens the cited version and anchors the source row', async ({ page }) => {
  await page.goto('/ask');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await expect(page.getByRole('heading', { name: '制度问答', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: '制度问题' }).fill('深圳 P5 酒店住宿限额是多少？');
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page.getByText(/住宿限额为 ¥500\/晚/)).toBeVisible();
  const citation = page.getByRole('button', { name: '住宿差旅标准 V3' });
  await citation.click();
  const drawer = page.getByRole('dialog', { name: '制度原文' });
  await expect(drawer.getByRole('row', { name: /P5–P6 一线城市/ })).toHaveAttribute('aria-current', 'true');
  await drawer.getByRole('link', { name: '在制度库查看' }).click();
  await expect(page).toHaveURL(/\/policies\?version=hotel-v3&anchor=/);
  await expect(page.getByRole('heading', { name: '制度库' })).toBeVisible();
  await expect(page.getByRole('row', { name: /P5–P6 一线城市/ })).toHaveAttribute('aria-current', 'true');
  await page.getByRole('navigation', { name: '制度版本' }).getByRole('link', { name: 'V2' }).click();
  await expect(page.getByRole('row', { name: /P5–P6 一线城市/ })).toContainText('¥480');
  await page.goto('/agent');
  await expect(page.getByRole('heading', { name: '差旅助手' }).first()).toBeVisible();
  await expect(page.getByText('深圳 P5 酒店住宿限额是多少？')).toHaveCount(0);
});

test('personal hotel quote can cross policy versions without starting a run', async ({ page }) => {
  await page.goto('/ask');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  const prompt = page.getByRole('textbox', { name: '制度问题' });
  await prompt.fill('深圳住宿每天 520 元可以吗？');
  await prompt.press('Enter');
  const card = page.getByRole('region', { name: '住宿费用试算' });
  await expect(card).toContainText('超出额度');
  await card.getByLabel('入住日期', { exact: true }).fill('2025-12-31');
  await card.getByLabel('住宿晚数').fill('2');
  await card.getByRole('button', { name: '重新试算' }).click();
  await expect(card).toContainText('¥980');
  await expect(card).toContainText('超出 ¥60');
  await card.getByText('逐晚限额与制度原文').click();
  await expect(card.getByRole('button', { name: /V2/ })).toBeVisible();
  await expect(card.getByRole('button', { name: /V3/ })).toBeVisible();
  await expect(page).toHaveURL(/\/ask$/);
});
