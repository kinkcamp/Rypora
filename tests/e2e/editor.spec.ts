import { test, expect, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

const editor = (page: Page) => page.getByRole('textbox', { name: 'Markdown 编辑器' });

/** CodeMirror renders one `.cm-line` per source line; join them back exactly. */
async function expectDoc(page: Page, text: string) {
  const expected = text.replace(/\n+$/, '');
  await expect
    .poll(() =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('.cm-content .cm-line'))
          .map((line) => line.textContent ?? '')
          .join('\n')
          .replace(/\n+$/, '')
      )
    )
    .toBe(expected);
}

async function selectRange(page: Page, from: number, to: number) {
  await page.evaluate(
    ([anchor, head]) => {
      const host = document.querySelector('.codemirror-host') as unknown as {
        __cmView?: { dispatch: (spec: Record<string, unknown>) => void };
      };
      host.__cmView!.dispatch({ selection: { anchor, head } });
    },
    [from, to]
  );
}

test('creates, edits, and saves a Markdown document', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await editor(page).fill('# Rypora\n\n- [x] 本地优先\n- [ ] 测试通过');
  await expect(page.getByRole('button', { name: '未保存', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rypora', exact: true }).last()).toBeVisible();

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
  await expectDoc(page, '# 中文标题\n\nHello **world**');
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await expect(page.getByRole('heading', { name: '中文标题' })).toBeVisible();
});

test('formats a selection and supports undo and redo', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await editor(page).fill('hello');
  await selectRange(page, 0, 5);
  await page.getByRole('button', { name: '粗体', exact: true }).click();
  await expectDoc(page, '**hello**');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expectDoc(page, 'hello');
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expectDoc(page, '**hello**');
});

test('switches modes without losing content and blocks unsafe HTML', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const source = '# 安全\n\n<script>window.__xss = true</script>\n\n[bad](javascript:alert(1))';
  await editor(page).fill(source);
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await expect(page.getByRole('heading', { name: '安全' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __xss?: boolean }).__xss)).toBeUndefined();
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
  await page.getByRole('button', { name: '源码', exact: true }).click();
  await expectDoc(page, source);
});

test('finds and replaces text, changes theme, and opens settings', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await editor(page).fill('Rypora rypora');
  await page.getByRole('button', { name: '查找', exact: true }).click();
  await page.getByRole('textbox', { name: '查找内容' }).fill('rypora');
  await page.getByRole('textbox', { name: '替换为' }).fill('Rypora');
  await page.getByRole('button', { name: '全部替换', exact: true }).click();
  await expectDoc(page, 'Rypora Rypora');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '深色', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('keeps the editor board and reading column centered', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await editor(page).fill('# 居中\n\n正文内容');
  const centerOf = async (locator: ReturnType<typeof page.locator>) => {
    const box = await locator.boundingBox();
    return box!.x + box!.width / 2;
  };
  expect(Math.abs(await centerOf(page.locator('.editor-workspace')) - await centerOf(page.locator('.center-pane')))).toBeLessThan(4);
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  expect(Math.abs(await centerOf(page.locator('.markdown-body')) - await centerOf(page.locator('.center-pane')))).toBeLessThan(4);
  await expect(page.getByRole('complementary', { name: '文档大纲' })).toBeVisible();
});

test('outline click scrolls the reading view to the target heading', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const sections = Array.from({ length: 30 }, (_, index) => `## 章节 ${index}\n\n段落内容 ${index}。\n`).join('\n');
  await editor(page).fill(`# 开头\n\n${sections}\n## 目标章节\n\n结束。`);
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await page.getByRole('button', { name: 'H2 目标章节' }).click();
  await expect.poll(() => page.locator('.preview-pane').evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
});

test('keeps Chinese text and emoji typed through the editor', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await editor(page).click();
  await page.keyboard.type('中文输入😀');
  await expectDoc(page, '中文输入😀');
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await expect(page.getByText('中文输入😀', { exact: true })).toBeVisible();
});

test('persists an unsaved recovery snapshot and restores it after reload', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await editor(page).fill('# 自动恢复\n\n尚未手动保存');
  await page.waitForTimeout(2_500);
  await page.reload();
  await expect(page.getByText('发现未保存的恢复内容')).toBeVisible();
  await page.getByRole('button', { name: '恢复', exact: true }).click();
  await expectDoc(page, '# 自动恢复\n\n尚未手动保存');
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
  await expectDoc(page, '# 恢复内容');
  await expect(page.getByRole('button', { name: '未保存', exact: true })).toBeVisible();
});

test('renders math, mermaid and footnotes in the reader', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await editor(page).fill([
    '# 增强渲染',
    '',
    '行内公式 $E=mc^2$。',
    '',
    '```mermaid',
    'graph TD; A-->B;',
    '```',
    '',
    '脚注[^注]',
    '',
    '[^注]: 脚注内容',
    ''
  ].join('\n'));
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await expect(page.locator('.markdown-body .katex').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.markdown-body .mermaid-rendered svg').first()).toBeVisible({ timeout: 20_000 });
});
