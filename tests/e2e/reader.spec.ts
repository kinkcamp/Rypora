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

test('keeps the widened overscan through the animation-frame pass', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  // Long unwrapped code lines make each section short (~90 px), so one jump
  // crosses many sections and the overscan width becomes observable.
  await page.evaluate(() => {
    const parts: string[] = [];
    for (let index = 0; index < 900; index += 1) {
      parts.push('```txt\n' + 'x'.repeat(8300) + '\n```');
    }
    const host = document.querySelector('.codemirror-host') as unknown as {
      __cmView?: { state: { doc: { length: number } }; dispatch: (spec: Record<string, unknown>) => void };
    };
    const view = host.__cmView!;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: parts.join('\n\n') } });
  });
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await page.waitForSelector('.v-section', { timeout: 60_000 });
  await page.waitForTimeout(1500);

  const result = await page.evaluate(async () => {
    const pane = document.querySelector('.preview-pane')!;
    pane.scrollTop += 3000;
    pane.dispatchEvent(new Event('scroll'));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const mountedSync = document.querySelectorAll('.v-section').length;
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    const mountedFrame = document.querySelectorAll('.v-section').length;
    return { mountedSync, mountedFrame };
  });
  // The frame pass recomputes the range; it must not shrink the window the
  // synchronous pass widened for the fast jump.
  expect(result.mountedFrame).toBeGreaterThanOrEqual(result.mountedSync);
});

test('keeps Mermaid rendering off the scroll path', async ({ page }) => {
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  await page.evaluate(() => {
    const parts: string[] = [];
    for (let index = 0; index < 200; index += 1) {
      parts.push(
        `## 图表 ${index}\n\n\`\`\`mermaid\ngraph TD\n  A${index}[开始] --> B${index}[处理]\n  B${index} --> C${index}[结束]\n\`\`\`\n\n${Array.from({ length: 10 }, (_, k) => `段落 ${index}-${k} 内容。`).join('\n\n')}\n`
      );
    }
    const host = document.querySelector('.codemirror-host') as unknown as {
      __cmView?: { state: { doc: { length: number } }; dispatch: (spec: Record<string, unknown>) => void };
    };
    const view = host.__cmView!;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: parts.join('\n') } });
  });
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await page.waitForSelector('.v-section', { timeout: 60_000 });
  // Let the first idle pass finish so nothing is still in flight when the
  // burst starts; a render already underway cannot be cancelled.
  await page.waitForSelector('.mermaid-rendered', { timeout: 30_000 });
  await page.waitForFunction(() => {
    const pane = document.querySelector('.preview-pane')!;
    const count = pane.querySelectorAll('.mermaid-rendered').length;
    const state = window as unknown as { __stableCount?: number; __stableSince?: number };
    if (state.__stableCount !== count) {
      state.__stableCount = count;
      state.__stableSince = performance.now();
      return false;
    }
    return performance.now() - (state.__stableSince ?? 0) > 400;
  }, { timeout: 30_000 });

  const baseline = await page.evaluate(() => {
    const pane = document.querySelector('.preview-pane')!;
    const counter = { added: 0 };
    (window as unknown as { __mermaidAdded: { added: number } }).__mermaidAdded = counter;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (node instanceof HTMLElement && node.classList.contains('mermaid-rendered')) counter.added += 1;
        }
      }
    }).observe(pane, { childList: true, subtree: true });
    return document.querySelectorAll('.mermaid-rendered').length;
  });
  const box = (await page.locator('.preview-pane').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Fire wheel events back to back over CDP so they arrive faster than the
  // idle window, the way a continuous trackpad flick does.
  const cdp = await page.context().newCDPSession(page);
  for (let step = 0; step < 30; step += 1) {
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      deltaX: 0,
      deltaY: 2500
    });
  }
  const during = await page.evaluate(
    () => (window as unknown as { __mermaidAdded: { added: number } }).__mermaidAdded.added
  );
  // A Mermaid render costs tens of milliseconds; none may run mid-scroll.
  expect(during).toBe(0);
  expect(baseline).toBeGreaterThan(0);

  await page.waitForTimeout(600);
  const settled = await page.evaluate(() => document.querySelectorAll('.mermaid-rendered').length);
  expect(settled).toBeGreaterThan(0);
});
