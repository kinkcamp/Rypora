import { describe, expect, it } from 'vitest';
import { createEditorState, documentStats, extractHeadings, updateContent } from '../../src/lib/editor';
import { renderMarkdown } from '../../src/lib/markdown';

function corpus(sizeInBytes: number): string {
  const encoder = new TextEncoder();
  const paragraph = 'Rypora 性能语料段落，包含中文、English、**bold**、`code` 与列表。\n\n- 项目一\n- 项目二\n\n';
  let text = '# 性能语料\n\n';
  while (encoder.encode(text).length < sizeInBytes) text += paragraph;
  return text;
}

/**
 * These budgets cover the browser fallback path (marked + DOMPurify under jsdom).
 * The desktop build renders through the Rust `comrak` pipeline instead; verify that
 * path with `cargo run --release --example bench -p rp-markdown`
 * (1 MB: ~27 ms render, ~17 ms headings on Apple Silicon).
 */
describe('rendering performance budget', () => {
  it('handles append edits on a 1 MB document within the input budget', () => {
    let state = createEditorState(corpus(1_000_000));
    const started = performance.now();
    for (let index = 0; index < 100; index += 1) {
      const end = state.content.length + 1;
      state = updateContent(state, state.content + 'x', { start: end, end }, { selectionEdit: true });
    }
    const elapsed = performance.now() - started;
    console.info(`[perf] 100 appends on 1MB=${elapsed.toFixed(1)}ms`);
    expect(elapsed).toBeLessThan(500);
  });

  it('renders a 100 KB document within the browser fallback budget', () => {
    const source = corpus(100_000);
    const started = performance.now();
    const html = renderMarkdown(source);
    const renderMs = performance.now() - started;
    console.info(`[perf] 100KB browser render=${renderMs.toFixed(1)}ms`);
    expect(html.length).toBeGreaterThan(0);
    expect(renderMs).toBeLessThan(400);
  });

  it('renders a 1 MB document within the browser fallback budget', () => {
    const source = corpus(1_000_000);
    const started = performance.now();
    const html = renderMarkdown(source);
    const renderMs = performance.now() - started;
    console.info(`[perf] 1MB browser render=${renderMs.toFixed(1)}ms`);
    expect(html.length).toBeGreaterThan(0);
    expect(renderMs).toBeLessThan(1_400);
  });

  it('keeps outline extraction and approximate stats off the blocking path', () => {
    const source = corpus(1_000_000);
    const started = performance.now();
    const headings = extractHeadings(source);
    const stats = documentStats(source, { approximate: true });
    const analysisMs = performance.now() - started;
    console.info(
      `[perf] 1MB headings+approx=${analysisMs.toFixed(1)}ms headings=${headings.length} words=${stats.words}`,
    );
    expect(headings.length).toBeGreaterThan(0);
    expect(stats.words).toBeGreaterThan(0);
    expect(analysisMs).toBeLessThan(120);
  });
});
