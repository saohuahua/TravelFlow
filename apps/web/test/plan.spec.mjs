import { expect, test } from '@playwright/test';

test('a planning draft can be created, saved, previewed and exported in three formats from the profile', async ({ page }) => {
  await page.goto('/profile?tab=trips&section=plans');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  const list = page.getByRole('region', { name: '规划草稿箱' });
  await expect(list).toBeVisible();
  await page.getByRole('button', { name: '新建规划' }).click();
  const editor = page.getByRole('region', { name: '规划草稿编辑' });
  await expect(editor).toBeVisible();
  await editor.getByLabel('规划标题').fill('去杭州的两天规划');
  await editor.getByRole('button', { name: '添加安排' }).first().click();
  await expect(editor.getByLabel('安排标题').first()).toBeVisible();
  await editor.getByRole('button', { name: '收起' }).first().click();
  await expect(editor.getByLabel('安排标题')).toHaveCount(0);
  await editor.getByRole('button', { name: '立即保存' }).click();
  await expect(editor.getByText('已保存')).toBeVisible();
  await editor.getByRole('button', { name: '生成预览' }).click();
  const preview = page.getByRole('region', { name: '规划预览与导出' });
  await expect(preview.getByText('规划草稿 · 非正式行程').first()).toBeVisible();

  const pdfPromise = page.waitForEvent('download');
  await editor.getByRole('button', { name: '导出文件' }).click();
  const pdfDownload = await pdfPromise;
  expect(pdfDownload.suggestedFilename()).toMatch(/^出行规划-.*-v2\.pdf$/);

  await preview.getByLabel('导出格式').click();
  await page.getByRole('option', { name: 'Word (.docx)' }).click();
  const docxPromise = page.waitForEvent('download');
  await editor.getByRole('button', { name: '导出文件' }).click();
  const docxDownload = await docxPromise;
  expect(docxDownload.suggestedFilename()).toMatch(/^出行规划-.*-v2\.docx$/);

  await preview.getByLabel('导出格式').click();
  await page.getByRole('option', { name: '日历 (.ics)' }).click();
  await editor.getByRole('button', { name: '生成预览' }).click();
  await expect(preview).toContainText('日历可导出');
  const icsPromise = page.waitForEvent('download');
  await editor.getByRole('button', { name: '导出文件' }).click();
  const icsDownload = await icsPromise;
  expect(icsDownload.suggestedFilename()).toMatch(/^出行规划-.*-v2\.ics$/);

  await editor.getByRole('button', { name: '← 返回列表' }).click();
  await expect(list.getByText('去杭州的两天规划').first()).toBeVisible();
});

test('concurrent editing triggers 409 conflict and saves local edits as a copy without losing changes', async ({ page, browser }) => {
  await page.goto('/profile?tab=trips&section=plans');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await page.getByRole('button', { name: '新建规划' }).click();
  const editor1 = page.getByRole('region', { name: '规划草稿编辑' });
  await expect(editor1).toBeVisible();
  await expect(page).toHaveURL(/plan=/);
  const planUrl = page.url();

  const ctx2 = await browser.newContext({ viewport: page.viewportSize() });
  const page2 = await ctx2.newPage();
  try {
    await page2.goto(planUrl);
    await page2.getByRole('button', { name: '以 陈宇 登录演示' }).click();
    const editor2 = page2.getByRole('region', { name: '规划草稿编辑' });
    await expect(editor2).toBeVisible();

    await editor1.getByLabel('规划标题').fill('窗口一已保存版本');
    await editor1.getByRole('button', { name: '立即保存' }).click();
    await expect(editor1.getByText('已保存')).toBeVisible();

    await editor2.getByLabel('规划标题').fill('窗口二本地未保存修改');
    await editor2.getByRole('button', { name: '立即保存' }).click();
    await expect(editor2.getByText('有新版本')).toBeVisible();
    await editor2.getByRole('button', { name: '另存为副本' }).click();
    await expect(editor2.getByLabel('规划标题')).toHaveValue('窗口二本地未保存修改（副本）');
    await expect(editor2.getByText('已保存')).toBeVisible();
  } finally {
    await ctx2.close();
  }
});

test('a planning question in a fresh conversation produces a saveable outline', async ({ page }) => {
  await page.goto('/trips');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await page.getByRole('textbox', { name: '差旅消息' }).fill('帮我规划去上海的三天出差行程');
  await page.getByRole('button', { name: '发送消息' }).click();
  const outline = page.getByRole('region', { name: '规划草稿' });
  await expect(outline).toBeVisible();
  await expect(outline.getByText('去上海的出行规划')).toBeVisible();
  await outline.getByRole('button', { name: '存为规划草稿' }).click();
  const editor = page.getByRole('region', { name: '规划草稿编辑' });
  await expect(editor).toBeVisible();
  await expect(editor.getByLabel('规划标题')).toHaveValue('去上海的出行规划');
  await expect(editor.getByLabel('城市')).toHaveValue('上海');
});
