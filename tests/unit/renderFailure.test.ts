import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { typeInto } from '../helpers/editorDriver';

vi.mock('../../src/lib/markdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/markdown')>();
  return {
    ...actual,
    renderDocumentAsync: vi.fn().mockRejectedValue(new Error('ipc payload too large'))
  };
});

describe('render failures', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('falls back to the browser renderer instead of leaving the reader blank', async () => {
    const { container } = render(App);
    await fireEvent.click(screen.getByRole('button', { name: '新建文档' }));
    await typeInto(container, '# 兜底标题\n\n正文', 400);
    await fireEvent.click(screen.getByRole('button', { name: '阅读' }));

    await waitFor(
      () => expect(screen.getByRole('heading', { name: '兜底标题' })).toBeInTheDocument(),
      { timeout: 5_000 }
    );
    expect(document.querySelector('.loading-overlay')).toBeNull();
    expect(document.querySelectorAll('.v-section').length).toBeGreaterThan(0);
  });
});
