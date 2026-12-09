import { test, expect, type Page } from '@playwright/test';

const WIDE_DOC = [
  '# Cadence Virtuoso 技术文档',
  '',
  '正文段落。',
  '',
  '```sh',
  'virtuoso -nograph source /tools/cds/setup/install_dir/tools.lnx86/dfII/etc/some/very/long/path/that/keeps/going/and/going/forever.cmd',
  '```',
  '',
  '| 命令 | 说明 | 示例 | 备注 | 版本 | 来源 | 权限 | 路径 |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  '| cdswhich | 查询安装 | cdswhich icfb | 常用 | 23.1 | 手册 | 用户 | /tools |',
  '',
  '结束段落。',
].join('\n');

interface Box {
  left: number;
  right: number;
  center: number;
}

async function boxes(page: Page) {
  return page.evaluate(() => {
    const measure = (selector: string): Box | null => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right, center: box.left + box.width / 2 };
    };
    return {
      window: window.innerWidth,
      workspace: measure('.editor-workspace'),
      center: measure('.center-pane'),
      preview: measure('.preview-pane'),
      body: measure('.markdown-body'),
    };
  });
}

test('read mode stays centered on wide windows', async ({ page }) => {
  await page.setViewportSize({ width: 2300, height: 1200 });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await page.getByRole('textbox', { name: 'Markdown 编辑器' }).fill(WIDE_DOC);
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  const geometry = await boxes(page);
  expect(Math.abs(geometry.body!.center - geometry.center!.center)).toBeLessThan(4);
  expect(geometry.body!.left).toBeGreaterThanOrEqual(0);
  expect(geometry.body!.right).toBeLessThanOrEqual(geometry.window + 1);
});

test('wide documents stay inside the viewport and centered in every mode', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await page.getByRole('textbox', { name: 'Markdown 编辑器' }).fill(WIDE_DOC);

  for (const mode of ['源码', '阅读'] as const) {
    await page.getByRole('button', { name: mode, exact: true }).click();
    const geometry = await boxes(page);
    const visible = mode === '源码' ? geometry.workspace : geometry.body;
    expect(visible, `${mode} mode content box`).not.toBeNull();
    expect(visible!.left, `${mode} mode left edge`).toBeGreaterThanOrEqual(0);
    expect(visible!.right, `${mode} mode right edge`).toBeLessThanOrEqual(geometry.window + 1);
    if (mode === '阅读') {
      expect(Math.abs(geometry.body!.center - geometry.center!.center)).toBeLessThan(4);
      expect(await page.getByRole('complementary', { name: '文档大纲' }).isVisible()).toBe(true);
    }
  }
});
