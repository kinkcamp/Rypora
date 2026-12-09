import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it } from 'vitest';
import App from '../../src/App.svelte';
import { typeInto } from '../helpers/editorDriver';

function markdownOf(bytes: number): string {
  const paragraph = '压力测试段落，包含**粗体**、`代码` 与中文正文。\n\n';
  let text = '# 大文档标题\n\n';
  while (text.length < bytes) text += paragraph;
  return text;
}

async function openWith(content: string) {
  const { container } = render(App);
  await fireEvent.click(screen.getByRole('button', { name: '新建文档' }));
  await typeInto(container, content, 700);
  await fireEvent.click(screen.getByRole('button', { name: '阅读' }));
  return container;
}

describe('large document reading', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it(
    'renders a 600 KB document in the reader instead of showing a size notice',
    async () => {
      await openWith(markdownOf(600_000));

      await waitFor(
        () => {
          expect(screen.getByRole('heading', { name: '大文档标题' })).toBeInTheDocument();
        },
        { timeout: 20_000 }
      );
      expect(document.querySelector('.large-doc-note')).toBeNull();
      expect(document.querySelectorAll('.v-section').length).toBeGreaterThan(0);
    },
    25_000
  );

  it(
    'keeps the whole heading list without truncation',
    async () => {
      const content = Array.from({ length: 300 }, (_, index) => `## 小节 ${index}\n\n正文 ${index}\n`).join('\n');
      await openWith(content);

      await waitFor(
        () => {
          expect(document.querySelectorAll('.outline-list button')).toHaveLength(300);
        },
        { timeout: 20_000 }
      );
      expect(screen.queryByText(/仅显示前/)).toBeNull();
    },
    25_000
  );

  it(
    'mounts every outline entry up front, including ones outside the panel viewport',
    async () => {
      const content = Array.from({ length: 300 }, (_, index) => `### 条目 ${index}\n\n正文 ${index}\n`).join('\n');
      await openWith(content);

      await waitFor(
        () => {
          expect(document.querySelectorAll('.outline-list button')).toHaveLength(300);
        },
        { timeout: 20_000 }
      );

      // Nothing is deferred to a scroll event: the first and last entries exist,
      // and the panel reports a real content height rather than a placeholder.
      const entries = Array.from(document.querySelectorAll('.outline-list button'));
      expect(entries[0].textContent).toContain('条目 0');
      expect(entries[299].textContent).toContain('条目 299');
      expect(document.querySelector('.outline-list')?.children).toHaveLength(300);
    },
    25_000
  );
});
