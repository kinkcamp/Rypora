import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

import { renderDocumentAsync } from '../../src/lib/markdown';

describe('native render sessions', () => {
  beforeEach(() => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    invoke.mockReset();
  });

  it('uses a single command for small documents', async () => {
    invoke.mockResolvedValue({ sections: [], headings: [], html_bytes: 0 });
    const result = await renderDocumentAsync('# small');
    expect(invoke).toHaveBeenCalledWith('render_markdown_document', { markdown: '# small' });
    expect(result).toEqual({ sections: [], headings: [], html_bytes: 0 });
  });

  it('streams large documents through a chunked render session', async () => {
    const source = 'a'.repeat(1_200_000);
    invoke.mockImplementation(async (command: string) => {
      switch (command) {
        case 'begin_render_session':
          return 'render-1';
        case 'finish_render_session':
          return { token: 'render-1', sectionCount: 3, headingCount: 2, htmlBytes: 10 };
        case 'read_render_sections':
          return [{ html: '<p>a</p>', headings: 0 }];
        case 'read_render_headings':
          return [{ level: 1, text: 'H', slug: 'h', line: 1 }];
        default:
          return undefined;
      }
    });

    const result = await renderDocumentAsync(source);
    const appended = invoke.mock.calls
      .filter(([command]) => command === 'append_render_chunk')
      .map(([, args]) => args.content.length);
    expect(appended.length).toBeGreaterThan(1);
    expect(appended.reduce((sum, size) => sum + size, 0)).toBe(source.length);
    expect(result?.sections).toHaveLength(3);
    expect(result?.headings).toHaveLength(2);
    expect(result?.html_bytes).toBe(10);
    expect(invoke).toHaveBeenLastCalledWith('end_render_session', { token: 'render-1' });
  });
});

describe('progressive rendering', () => {
  beforeEach(() => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    invoke.mockReset();
  });

  it('renders a saved document from its path without uploading the text', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'render_document_path') {
        return { token: 'p1', sectionCount: 1, headingCount: 1, htmlBytes: 4 };
      }
      if (command === 'read_render_sections') return [{ html: '<h1>H</h1>', headings: 1 }];
      if (command === 'read_render_headings') return [{ level: 1, text: 'H', slug: 'h', line: 1 }];
      return undefined;
    });

    const result = await renderDocumentAsync('# H', { path: '/tmp/saved.md' });
    expect(invoke).toHaveBeenCalledWith('render_document_path', { path: '/tmp/saved.md' });
    expect(invoke.mock.calls.some(([command]) => command === 'append_render_chunk')).toBe(false);
    expect(result?.sections).toHaveLength(1);
  });

  it('reports partial sections before the whole document arrives', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'render_document_path') {
        return { token: 'p2', sectionCount: 3, headingCount: 1, htmlBytes: 9 };
      }
      if (command === 'read_render_sections') return [{ html: '<p>x</p>', headings: 0 }];
      if (command === 'read_render_headings') return [{ level: 1, text: 'H', slug: 'h', line: 1 }];
      return undefined;
    });
    const progress: number[] = [];
    const result = await renderDocumentAsync('# H', {
      path: '/tmp/saved.md',
      onProgress: (partial) => progress.push(partial.sections.length)
    });
    expect(progress).toEqual([1, 2, 3, 3, 3]);
    expect(result?.sections).toHaveLength(3);
  });
});
