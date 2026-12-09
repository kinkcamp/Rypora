import { render, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import VirtualReader from '../../src/components/VirtualReader.svelte';

const renderMock = vi.fn(async (id: string, _code: string) => ({ svg: `<svg data-id="${id}"></svg>` }));
const initializeMock = vi.fn((_config?: Record<string, unknown>) => undefined);

vi.mock('mermaid', () => ({
  default: {
    initialize: (config?: Record<string, unknown>) => initializeMock(config),
    render: (id: string, code: string) => renderMock(id, code)
  }
}));

const headings = [{ slug: '标题一' }, { slug: '小节' }];

describe('reader enhancements', () => {
  beforeEach(() => {
    renderMock.mockClear();
    initializeMock.mockClear();
  });

  it('renders math with KaTeX, assigns heading anchors and resolves in-document links', async () => {
    const { container } = render(VirtualReader, {
      props: {
        sections: [
          {
            html: '<h1>标题一</h1><p>行内 <span data-math-style="inline">E=mc^2</span></p><p><a href="#%E5%B0%8F%E8%8A%82">跳转</a></p>',
            headings: 2
          }
        ],
        headings,
        enabled: true
      }
    });

    await waitFor(() => expect(container.querySelector('.katex')).not.toBeNull(), { timeout: 5_000 });
    expect(container.querySelector('h1')?.id).toBe('标题一');
    expect(container.querySelector('a')?.getAttribute('data-rypora-link')).toBe('true');
  });

  it('renders mermaid code blocks and reports failures without losing the source', async () => {
    const { container } = render(VirtualReader, {
      props: {
        sections: [{ html: '<pre><code class="language-mermaid">graph TD; A-->B;</code></pre>', headings: 0 }],
        headings: [],
        enabled: true
      }
    });

    await waitFor(() => expect(container.querySelector('.mermaid-rendered')).not.toBeNull(), { timeout: 5_000 });
    expect(renderMock).toHaveBeenCalled();
    expect(initializeMock).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: 'strict' }));
  });

  it('keeps the source and shows an error when mermaid rendering fails', async () => {
    renderMock.mockRejectedValueOnce(new Error('bad diagram'));
    const { container } = render(VirtualReader, {
      props: {
        sections: [{ html: '<pre><code class="language-mermaid">not a diagram</code></pre>', headings: 0 }],
        headings: [],
        enabled: true
      }
    });

    await waitFor(() => expect(container.querySelector('.mermaid-error')).not.toBeNull(), { timeout: 5_000 });
    expect(container.textContent).toContain('bad diagram');
    expect(container.querySelector('code.language-mermaid')).not.toBeNull();
  });

  it('defers mermaid rendering while the reader is being scrolled', async () => {
    const { container } = render(VirtualReader, {
      props: {
        sections: [{ html: '<pre><code class="language-mermaid">graph TD; A-->B;</code></pre>', headings: 0 }],
        headings: [],
        enabled: true
      }
    });
    const pane = container.querySelector('.preview-pane')!;

    // Scroll for longer than the idle window: enhancement must stay off the
    // scroll path, because a Mermaid render costs tens of milliseconds.
    for (let step = 0; step < 8; step += 1) {
      pane.dispatchEvent(new Event('scroll'));
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    expect(renderMock).not.toHaveBeenCalled();

    await waitFor(() => expect(renderMock).toHaveBeenCalled(), { timeout: 5_000 });
  });

  it('initializes mermaid once for many diagrams', async () => {
    const html = Array.from(
      { length: 3 },
      (_, index) => `<pre><code class="language-mermaid">graph TD; A${index}-->B${index};</code></pre>`
    ).join('');
    render(VirtualReader, {
      props: { sections: [{ html, headings: 0 }], headings: [], enabled: true }
    });

    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(3), { timeout: 5_000 });
    expect(initializeMock).toHaveBeenCalledTimes(1);
  });
});
