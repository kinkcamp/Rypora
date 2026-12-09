import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractHeadings,
  locateHeadingSection,
  renderDocumentAsync,
  renderMarkdown,
  renderMarkdownAsync,
  splitHtmlSections
} from '../../src/lib/markdown';

function parse(html: string): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = html;
  return container;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('safe Markdown rendering', () => {
  it('renders GFM tables, tasks, and strikethrough', () => {
    const root = parse(renderMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |\n\n- [x] done\n- [ ] todo\n\n~~gone~~'));
    expect(root.querySelector('table')).not.toBeNull();
    expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(root.querySelector('del')?.textContent).toBe('gone');
  });

  it('keeps safe HTML while removing scripts and event handlers', () => {
    const root = parse(renderMarkdown('<div class="note"><strong>safe</strong></div>\n\n<script>globalThis.pwned = true</script>\n\n<img src="x" onerror="globalThis.pwned = true">'));
    expect(root.querySelector('div.note strong')?.textContent).toBe('safe');
    expect(root.querySelector('script')).toBeNull();
    expect(root.querySelector('img')?.hasAttribute('onerror')).toBe(false);
    expect((globalThis as { pwned?: boolean }).pwned).toBeUndefined();
  });

  it.each([
    '[click](javascript:alert(1))',
    '[click](JaVaScRiPt:alert(1))',
    '[click](jav&#x61;script:alert(1))',
    '<a href="javascript:alert(1)">click</a>',
    '<a href="java\nscript:alert(1)">click</a>',
  ])('removes unsafe links: %s', (markdown) => {
    const root = parse(renderMarkdown(markdown));
    const link = root.querySelector('a');
    expect(link?.getAttribute('href') ?? '').not.toMatch(/^\s*javascript:/i);
  });

  it('retains safe links and relative images without fetching them', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const html = renderMarkdown('[safe](https://example.com)\n\n![local](images/diagram.png)');
    const root = parse(html);

    expect(root.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
    expect(root.querySelector('img')?.getAttribute('src')).toBe('images/diagram.png');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks remote images without removing their Markdown source', () => {
    const root = parse(renderMarkdown('![remote](https://example.com/track.png)'));
    const image = root.querySelector('img');
    expect(image).not.toBeNull();
    expect(image?.hasAttribute('src')).toBe(false);
    expect(image?.getAttribute('alt')).toContain('remote');
  });

  it('extracts plain heading text and stable unique identifiers', () => {
    const headings = extractHeadings('# Hello *world*\n\n## Hello world\n\n```md\n# ignored\n```');
    expect(headings).toMatchObject([
      { level: 1, text: 'Hello world', line: 1 },
      { level: 2, text: 'Hello world', line: 3 },
    ]);
    expect(headings[0].id).not.toBe(headings[1].id);
  });
});

describe('renderer dispatch', () => {
  it('falls back to the browser pipeline when the Tauri runtime is absent', async () => {
    const source = '# 标题\n\n- [x] done\n\n| A | B |\n| --- | --- |\n| 1 | 2 |';
    await expect(renderMarkdownAsync(source)).resolves.toBe(renderMarkdown(source));
  });

  it('routes to the native command when the Tauri runtime is present', async () => {
    vi.resetModules();
    const invoke = vi.fn().mockResolvedValue('<h1>native</h1>');
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    vi.doMock('@tauri-apps/api/core', () => ({ invoke }));

    try {
      const module = await import('../../src/lib/markdown');
      await expect(module.renderMarkdownAsync('# native')).resolves.toBe('<h1>native</h1>');
      expect(invoke).toHaveBeenCalledWith('render_markdown', { markdown: '# native' });
    } finally {
      vi.doUnmock('@tauri-apps/api/core');
      vi.resetModules();
    }
  });

  it('has no chunked document renderer in browser mode', async () => {
    await expect(renderDocumentAsync('# x')).resolves.toBeNull();
  });

  it('deserializes the native chunked document payload', async () => {
    vi.resetModules();
    const payload = {
      sections: [
        { html: '<h1>标题</h1>\n', headings: 1 },
        { html: '<p>正文</p>\n', headings: 0 }
      ],
      headings: [{ level: 1, text: '标题', slug: '标题', line: 1 }],
      html_bytes: 24
    };
    const invoke = vi.fn().mockResolvedValue(payload);
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    vi.doMock('@tauri-apps/api/core', () => ({ invoke }));

    try {
      const module = await import('../../src/lib/markdown');
      const document = await module.renderDocumentAsync('# 标题\n\n正文');
      expect(document?.sections).toEqual(payload.sections);
      expect(document?.headings[0].slug).toBe('标题');
      expect(invoke).toHaveBeenCalledWith('render_markdown_document', { markdown: '# 标题\n\n正文' });
    } finally {
      vi.doUnmock('@tauri-apps/api/core');
      vi.resetModules();
    }
  });
});

describe('outline to section mapping', () => {
  const html = [
    '<h1>标题</h1>\n',
    '<p>正文</p>\n',
    '<blockquote>\n<h2>引用小节</h2>\n<p>引用正文</p>\n</blockquote>\n',
    '<h2>第二节</h2>\n',
    '<p>更多正文</p>\n'
  ].join('');

  it('counts headings at any depth so quoted headings are not lost', () => {
    const sections = splitHtmlSections(html, 4_096);

    // One section here, but the count must still be 3: the blockquoted <h2> is in
    // the outline list too, and a mismatch shifts every later index.
    expect(sections.reduce((total, section) => total + section.headings, 0)).toBe(3);
  });

  it('maps a heading index onto its section and offset', () => {
    const sections = splitHtmlSections(html, 4_096);

    expect(locateHeadingSection(sections, 0)).toEqual({ section: 0, local: 0 });
    expect(locateHeadingSection(sections, 2)).toEqual({ section: 0, local: 2 });
  });

  it('skips sections without headings instead of consuming their index', () => {
    const sections = [
      { html: '<h1>a</h1>', headings: 1 },
      { html: '<p>只有正文</p>', headings: 0 },
      { html: '<h2>b</h2>', headings: 1 }
    ];

    // The empty slice used to absorb index 1, sending the click to the wrong block.
    expect(locateHeadingSection(sections, 1)).toEqual({ section: 2, local: 0 });
    expect(locateHeadingSection(sections, 2)).toBeNull();
    expect(locateHeadingSection(sections, -1)).toBeNull();
  });
});

describe('browser math placeholders', () => {
  it('turns inline and display math into KaTeX placeholders', () => {
    const root = parse(renderMarkdown('行内 $E=mc^2$ 公式。\n\n$$\n\\int_0^1 x dx\n$$'));
    expect(root.querySelector('[data-math-style="inline"]')?.textContent).toBe('E=mc^2');
    expect(root.querySelector('[data-math-style="display"]')?.textContent).toContain('\\int_0^1');
  });

  it('does not treat currency-like text as math', () => {
    const root = parse(renderMarkdown('价格 $5 和 $10'));
    expect(root.querySelector('[data-math-style]')).toBeNull();
  });
});
