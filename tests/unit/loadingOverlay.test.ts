import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import LoadingOverlay from '../../src/components/LoadingOverlay.svelte';

describe('LoadingOverlay', () => {
  it('announces the label and shows measured progress', () => {
    const { container } = render(LoadingOverlay, {
      props: { label: '正在读取文档…', progress: 42 }
    });

    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(container.querySelector('.loading-label')?.textContent).toBe('正在读取文档…');
    expect(container.querySelector('.loading-percent')?.textContent).toBe('42%');
    expect((container.querySelector('.loading-bar') as HTMLElement).style.width).toBe('42%');
  });

  it('omits the progress bar when progress cannot be measured', () => {
    const { container } = render(LoadingOverlay, {
      props: { label: '正在渲染文档…', progress: null }
    });

    expect(container.querySelector('.loading-track')).toBeNull();
    expect(container.querySelector('.spinner')).not.toBeNull();
    expect(container.querySelector('.loading-label')?.textContent).toBe('正在渲染文档…');
  });

  it('clamps out-of-range progress', () => {
    const { container } = render(LoadingOverlay, { props: { label: '加载中', progress: 140 } });
    expect((container.querySelector('.loading-bar') as HTMLElement).style.width).toBe('100%');
    expect(container.querySelector('.loading-percent')?.textContent).toBe('100%');
  });
});
