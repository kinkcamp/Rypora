import { test, expect, type Page } from '@playwright/test';

async function seed(page: Page, blocks = 400) {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await page.evaluate((count) => {
    const parts: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const size = index % 7 === 0 ? 40 : index % 3 === 0 ? 12 : 4;
      parts.push(`## 章节 ${index}\n\n${Array.from({ length: size }, (_, k) => `段落 ${index}-${k} 内容。`).join('\n\n')}\n`);
    }
    const host = document.querySelector('.codemirror-host') as unknown as {
      __cmView?: { state: { doc: { length: number } }; dispatch: (spec: Record<string, unknown>) => void };
    };
    const view = host.__cmView!;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: parts.join('\n') } });
  }, blocks);
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await page.waitForSelector('.v-section', { timeout: 20_000 });
}

async function coverage(page: Page) {
  return page.evaluate(() => {
    const pane = document.querySelector('.preview-pane')!;
    const rect = pane.getBoundingClientRect();
    const nodes = Array.from(document.querySelectorAll('.v-section'))
      .map((node) => node.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    const top = rect.top;
    const bottom = rect.bottom;
    // The article carries 42px of top padding, so the first block legitimately
    // starts below the pane's top edge when scrollTop is 0.
    const contentTop = top + 64;
    let gap = 0;
    for (let index = 1; index < nodes.length; index += 1) {
      gap = Math.max(gap, nodes[index].top - nodes[index - 1].bottom);
    }
    return {
      mounted: nodes.length,
      coveredTop: nodes.some((box) => box.top <= contentTop && box.bottom > contentTop),
      coveredBottom: nodes.some((box) => box.top < bottom - 2 && box.bottom >= bottom - 2),
      gap: Math.round(gap)
    };
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('keeps the viewport covered during fast scrolling', async ({ page }) => {
  await seed(page);
  for (let step = 0; step < 25; step += 1) {
    const state = await page.evaluate(async () => {
      const pane = document.querySelector('.preview-pane')!;
      pane.scrollTop += pane.clientHeight * 5;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { scrollTop: pane.scrollTop, scrollHeight: pane.scrollHeight };
    });
    if (state.scrollTop >= state.scrollHeight) break;
    const result = await coverage(page);
    expect(result.coveredTop, `step ${step} top`).toBe(true);
    expect(result.coveredBottom, `step ${step} bottom`).toBe(true);
    expect(result.gap, `step ${step} gap`).toBeLessThan(4);
  }
});

test('re-covers the viewport when the reader becomes visible again', async ({ page }) => {
  await seed(page);
  await page.evaluate(async () => {
    const pane = document.querySelector('.preview-pane')!;
    pane.scrollTop = Math.max(0, pane.scrollHeight / 2);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.getByRole('button', { name: '源码', exact: true }).click();
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await page.waitForTimeout(150);
  const result = await coverage(page);
  expect(result.coveredTop).toBe(true);
  expect(result.coveredBottom).toBe(true);
  expect(result.gap).toBeLessThan(4);
});

test('re-covers the viewport after the window is resized', async ({ page }) => {
  await seed(page);
  await page.setViewportSize({ width: 900, height: 1000 });
  await page.waitForTimeout(200);
  const afterResize = await coverage(page);
  expect(afterResize.coveredTop).toBe(true);
  expect(afterResize.coveredBottom).toBe(true);
  await page.evaluate(async () => {
    const pane = document.querySelector('.preview-pane')!;
    pane.scrollTop += pane.clientHeight * 3;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.waitForTimeout(150);
  const afterScroll = await coverage(page);
  expect(afterScroll.coveredTop).toBe(true);
  expect(afterScroll.coveredBottom).toBe(true);
  expect(afterScroll.gap).toBeLessThan(4);
});
