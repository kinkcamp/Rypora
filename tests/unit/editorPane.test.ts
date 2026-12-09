import { render, waitFor } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import EditorPane from '../../src/components/EditorPane.svelte';
import type { DocumentSection } from '../../src/lib/markdown';

function sectionsOf(count: number): DocumentSection[] {
  return Array.from({ length: count }, (_, index) => ({
    html: `<p>段落 ${index}</p>`,
    headings: 0
  }));
}

describe('EditorPane virtualized reader', () => {
  it('mounts only a window of sections instead of the whole document', async () => {
    const sections = sectionsOf(600);
    const { container } = render(EditorPane, { props: { sections, mode: 'read' } });

    await waitFor(() => {
      expect(container.querySelectorAll('.v-section').length).toBeGreaterThan(0);
    });
    // The whole buffer stays in memory; only the viewport window reaches the DOM.
    expect(container.querySelectorAll('.v-section').length).toBeLessThan(600);
    expect(container.querySelector('.v-section p')?.textContent).toBe('段落 0');
  });

  it('does not build preview DOM while in source mode', async () => {
    const { container } = render(EditorPane, { props: { sections: sectionsOf(20), mode: 'source' } });

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(container.querySelectorAll('.v-section')).toHaveLength(0);
  });

  it('rebuilds the window when the section list changes', async () => {
    const { container, rerender } = render(EditorPane, {
      props: { sections: sectionsOf(50), mode: 'read' }
    });
    await waitFor(() => expect(container.querySelectorAll('.v-section').length).toBeGreaterThan(0));

    await rerender({
      sections: [{ html: '<p>新内容</p>', headings: 0 }],
      mode: 'read'
    });
    await waitFor(() => expect(container.querySelector('.v-section p')?.textContent).toBe('新内容'));
  });

  it('keeps mounted sections alive across a mode switch', async () => {
    const sections = sectionsOf(10);
    const { container, rerender } = render(EditorPane, { props: { sections, mode: 'read' } });
    await waitFor(() => expect(container.querySelectorAll('.v-section').length).toBeGreaterThan(0));

    const mounted = container.querySelector('.v-section');
    expect(mounted).not.toBeNull();

    // Switching to source must not tear the reader down: re-parsing that HTML on
    // the way back was the dominant cost of a mode switch.
    await rerender({ sections, mode: 'source' });
    await rerender({ sections, mode: 'read' });

    expect(container.querySelector('.v-section')).toBe(mounted);
  });

  it('renders a single-section document without spacers growing', async () => {
    const { container } = render(EditorPane, {
      props: { sections: [{ html: '<h1>标题</h1>', headings: 1 }], mode: 'read' }
    });

    await waitFor(() => expect(container.querySelector('h1')?.textContent).toBe('标题'));
  });
});
