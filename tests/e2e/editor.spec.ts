import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('creates, edits, and saves a Markdown document', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Markdown 编辑器' });
  await editor.fill('# Rypora\n\n- [x] 本地优先\n- [ ] 测试通过');
  await expect(page.getByRole('heading', { name: 'Rypora', exact: true }).last()).toBeVisible();
  await expect(page.getByRole('button', { name: '未保存', exact: true })).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
  });
  const downloadPromise = page.waitForEvent('download', { timeout: 5_000 }).catch(() => null);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('button', { name: '已保存', exact: true })).toBeVisible({ timeout: 10_000 });
  const download = await downloadPromise;
  if (download) expect(download.suggestedFilename()).toMatch(/\.md$/);
});

test('opens a UTF-8 file through the file chooser', async ({ page }) => {
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '打开文件', exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: '中文 文档.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# 中文标题\n\nHello **world**')
  });
  await expect(page.getByRole('textbox', { name: 'Markdown 编辑器' })).toHaveValue('# 中文标题\n\nHello **world**');
  await expect(page.getByRole('heading', { name: '中文标题' })).toBeVisible();
});

test('formats a selection and supports undo and redo', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Markdown 编辑器' });
  await editor.fill('hello');
  await editor.evaluate((element: HTMLTextAreaElement) => {
    element.focus();
    element.setSelectionRange(0, 5);
    element.dispatchEvent(new Event('select', { bubbles: true }));
  });
  await page.getByRole('button', { name: '粗体', exact: true }).click();
  await expect(editor).toHaveValue('**hello**');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(editor).toHaveValue('hello');
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect(editor).toHaveValue('**hello**');
});

test('switches modes without losing content and blocks unsafe HTML', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Markdown 编辑器' });
  await editor.fill('# 安全\n\n<script>window.__xss = true</script>\n\n[bad](javascript:alert(1))');
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await expect(page.getByRole('heading', { name: '安全' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __xss?: boolean }).__xss)).toBeUndefined();
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
  await page.getByRole('button', { name: '源码', exact: true }).click();
  await expect(editor).toHaveValue('# 安全\n\n<script>window.__xss = true</script>\n\n[bad](javascript:alert(1))');
});

test('finds and replaces text, changes theme, and opens settings', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Markdown 编辑器' });
  await editor.fill('Rypora rypora');
  await page.getByRole('button', { name: '查找', exact: true }).click();
  await page.getByRole('textbox', { name: '查找内容' }).fill('rypora');
  await page.getByRole('textbox', { name: '替换为' }).fill('Rypora');
  await page.getByRole('button', { name: '全部替换', exact: true }).click();
  await expect(editor).toHaveValue('Rypora Rypora');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '深色', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('keeps the editor board and reading column centered', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Markdown 编辑器' });
  await editor.fill('# 居中\n\n正文内容');
  const viewport = page.viewportSize()!;
  const centerOf = async (locator: ReturnType<typeof page.locator>) => {
    const box = await locator.boundingBox();
    return box!.x + box!.width / 2;
  };
  expect(Math.abs(await centerOf(page.locator('.editor-workspace')) - viewport.width / 2)).toBeLessThan(4);
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  expect(Math.abs(await centerOf(page.locator('.markdown-body')) - await centerOf(page.locator('.center-pane')))).toBeLessThan(4);
  await expect(page.getByRole('complementary', { name: '文件侧边栏' })).toBeHidden();
  await expect(page.getByRole('complementary', { name: '文档大纲' })).toBeVisible();
});

test('outline click scrolls the reading view to the target heading', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const sections = Array.from({ length: 30 }, (_, index) => `## 章节 ${index}\n\n段落内容 ${index}。\n`).join('\n');
  await page.getByRole('textbox', { name: 'Markdown 编辑器' }).fill(`# 开头\n\n${sections}\n## 目标章节\n\n结束。`);
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await page.getByRole('button', { name: 'H2 目标章节' }).click();
  await expect.poll(() => page.locator('.preview-pane').evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
});

test('preserves Chinese IME composition input and emoji', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Markdown 编辑器' });
  await editor.focus();
  await editor.evaluate((element: HTMLTextAreaElement) => {
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    element.value = '中文输入😀';
    element.dispatchEvent(new CompositionEvent('compositionupdate', { data: '中文输入😀', bubbles: true }));
    element.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText', data: '中文输入😀', bubbles: true }));
    element.dispatchEvent(new CompositionEvent('compositionend', { data: '中文输入😀', bubbles: true }));
  });
  await expect(editor).toHaveValue('中文输入😀');
  await expect(page.getByText('中文输入😀', { exact: true })).toBeVisible();
});

test('persists an unsaved recovery snapshot and restores it after reload', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Markdown 编辑器' });
  await editor.fill('# 自动恢复\n\n尚未手动保存');
  await page.waitForTimeout(1_200);
  await page.reload();
  await expect(page.getByText('发现未保存的恢复内容')).toBeVisible();
  await page.getByRole('button', { name: '恢复', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Markdown 编辑器' })).toHaveValue('# 自动恢复\n\n尚未手动保存');
  await expect(page.getByRole('button', { name: '未保存', exact: true })).toBeVisible();
});

test('offers recovery for a persisted unsaved snapshot', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('rypora.recovery', JSON.stringify([
      {
        id: 'recovery-test',
        documentPath: null,
        documentName: 'Untitled.md',
        content: '# 恢复内容',
        savedAt: Date.now()
      }
    ]));
  });
  await page.reload();
  await expect(page.getByText('发现未保存的恢复内容')).toBeVisible();
  await page.getByRole('button', { name: '恢复', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Markdown 编辑器' })).toHaveValue('# 恢复内容');
  await expect(page.getByRole('button', { name: '未保存', exact: true })).toBeVisible();
});
