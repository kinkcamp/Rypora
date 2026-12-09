import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { describe, expect, it, beforeEach } from 'vitest';
import App from '../src/App.svelte';
import { cmView, selectRange, typeInto } from '../tests/helpers/editorDriver';


describe('Rypora application', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('starts with a welcome screen and creates an editable document', async () => {
    render(App);
    expect(screen.getByRole('heading', { name: 'Rypora' })).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: '新建文档' }));
    expect(screen.getByRole('textbox', { name: 'Markdown 编辑器' })).toBeInTheDocument();
    expect(screen.getByText('未保存')).toBeInTheDocument();
  });

  it('keeps content when switching between source and read modes', async () => {
    const { container } = render(App);
    await fireEvent.click(screen.getByRole('button', { name: '新建文档' }));
    await typeInto(container, '# 标题\n\n**正文**');

    await fireEvent.click(screen.getByRole('button', { name: '阅读' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '标题' })).toBeInTheDocument());

    await fireEvent.click(screen.getByRole('button', { name: '源码' }));
    const view = cmView(container);
    expect(view.state.doc.length).toBe('# 标题\n\n**正文**'.length);
  });

  it('no longer offers the removed live preview mode', async () => {
    render(App);
    await fireEvent.click(screen.getByRole('button', { name: '新建文档' }));
    expect(screen.queryByRole('button', { name: '实时' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '源码' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '阅读' })).toBeInTheDocument();
  });

  it('renders the latest content when entering read mode after source edits', async () => {
    const { container } = render(App);
    await fireEvent.click(screen.getByRole('button', { name: '新建文档' }));

    await typeInto(container, '# 第一版\n\n正文');
    await new Promise((resolve) => setTimeout(resolve, 400));
    // A second edit in source mode must not re-render, but the reader has to pick
    // up the newest text when it is opened.
    await typeInto(container, '# 第二版\n\n正文更新');
    await new Promise((resolve) => setTimeout(resolve, 400));

    await fireEvent.click(screen.getByRole('button', { name: '阅读' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '第二版' })).toBeInTheDocument());
  });

  it('keeps the outline in sync while editing in source mode', async () => {
    const { container } = render(App);
    await fireEvent.click(screen.getByRole('button', { name: '新建文档' }));

    await typeInto(container, '## 第一节\n\n正文\n');
    // Source mode skips the preview render, but the outline still has to follow
    // the text: outline clicks navigate by heading line/index, so a stale list
    // sends the caret to the wrong place.
    await waitFor(
      () => expect(container.querySelectorAll('.outline-list button')).toHaveLength(1),
      { timeout: 4_000 }
    );

    await typeInto(container, '## 第一节\n\n正文\n\n## 第二节\n\n更多正文\n');
    await waitFor(
      () => expect(container.querySelectorAll('.outline-list button')).toHaveLength(2),
      { timeout: 4_000 }
    );
    expect(container.querySelectorAll('.outline-list button')[1].textContent).toContain('第二节');
  });

  it('formats the current selection and supports undo and redo', async () => {
    const { container } = render(App);
    await fireEvent.click(screen.getByRole('button', { name: '新建文档' }));
    await typeInto(container, 'hello');
    await selectRange(container, 0, 5);

    await fireEvent.click(screen.getByRole('button', { name: '粗体' }));
    await waitFor(() => expect(cmView(container).state.doc.length).toBe('**hello**'.length));

    await fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    await waitFor(() => expect(cmView(container).state.doc.length).toBe('hello'.length));

    await fireEvent.click(screen.getByRole('button', { name: '重做' }));
    await waitFor(() => expect(cmView(container).state.doc.length).toBe('**hello**'.length));
  });

  it('opens settings and persists the selected theme', async () => {
    render(App);
    await fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await fireEvent.click(screen.getByRole('button', { name: '深色' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(JSON.parse(localStorage.getItem('rypora:settings') ?? '{}').theme).toBe('dark');
  });

  it('continues Markdown lists on Enter', async () => {
    const { container } = render(App);
    await fireEvent.click(screen.getByRole('button', { name: '新建文档' }));
    await typeInto(container, '- item');
    await selectRange(container, 6, 6);

    const editor = screen.getByRole('textbox', { name: 'Markdown 编辑器' });
    await fireEvent.keyDown(editor, { key: 'Enter' });
    await waitFor(() => {
      const view = cmView(container);
      expect(view.state.doc.length).toBe('- item\n- '.length);
    });
  });

  it('shows only implemented actions in the menu', () => {
    render(App);
    expect(screen.queryByRole('button', { name: '导出' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'AI 助手' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关于 Rypora' })).toBeInTheDocument();
  });
});
