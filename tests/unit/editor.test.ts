import { describe, expect, it } from 'vitest';
import {
  applyFormat,
  canRedo,
  canUndo,
  createEditorState,
  completeSave,
  cycleMatchIndex,
  documentStats,
  extractHeadings,
  findMatches,
  getCursorPosition,
  headingAtOffset,
  jumpToHeading,
  redo,
  replaceAll,
  replaceOne,
  undo,
  updateContent,
} from '../../src/lib/editor';

const selection = (start: number, end = start) => ({ start, end });

describe('editor history', () => {
  it('approximate stats skip grapheme segmentation for huge documents', () => {
    const stats = documentStats('😀😀 ab', { approximate: true });
    expect(stats.characters).toBe(5);
    expect(stats.charactersWithoutSpaces).toBe(4);
    expect(stats.emoji).toBe(0);
    expect(stats.words).toBe(1);
  });

  it('only marks the saved revision clean when no newer edit exists', () => {
    let state = createEditorState('');
    state = updateContent(state, 'first', selection(5));
    const savedRevision = state.revision;
    state = completeSave(state, savedRevision);
    expect(state.saveStatus).toBe('saved');
    expect(state.savedRevision).toBe(savedRevision);

    state = updateContent(state, 'first newer', selection(11));
    state = completeSave(state, savedRevision);
    expect(state.saveStatus).toBe('unsaved');
    expect(state.savedRevision).toBe(savedRevision);
  });

  it('uses selection geometry for trusted input edits and preserves undo history', () => {
    let state = { ...createEditorState('hello world'), selection: selection(6, 11) };
    state = updateContent(state, 'hello Rust', selection(9), { selectionEdit: true, now: 100 });
    expect(state.content).toBe('hello Rust');
    expect(undo(state).content).toBe('hello world');
    state = updateContent(state, 'hello Rust!', selection(10), { selectionEdit: true, now: 2_000 });
    expect(state.content).toBe('hello Rust!');
    expect(undo(state).content).toBe('hello Rust');
  });

  it('coalesces contiguous typing and supports undo and redo', () => {
    let state = createEditorState('');
    state = updateContent(state, 'a', selection(1), { now: 100 });
    state = updateContent(state, 'ab', selection(2), { now: 200 });
    state = updateContent(state, 'abc', selection(3), { now: 300 });

    expect(state.content).toBe('abc');
    expect(canUndo(state)).toBe(true);
    const undone = undo(state);
    expect(undone.content).toBe('');
    expect(canUndo(undone)).toBe(false);
    expect(canRedo(undone)).toBe(true);
    expect(redo(undone).content).toBe('abc');
  });

  it('coalesces contiguous backspaces but not paste-sized edits', () => {
    let state = createEditorState('abcd');
    state = updateContent(state, 'abc', selection(3), { now: 100 });
    state = updateContent(state, 'ab', selection(2), { now: 200 });
    expect(undo(state).content).toBe('abcd');

    let pasted = createEditorState('a');
    pasted = updateContent(pasted, 'a', selection(1), { now: 100 });
    pasted = updateContent(pasted, 'abcd', selection(4), { now: 200 });
    pasted = updateContent(pasted, 'abcde', selection(5), { now: 300 });
    expect(undo(pasted).content).toBe('a');
  });

  it('does not merge non-contiguous edits or edits after the merge window', () => {
    let state = createEditorState('ab');
    state = updateContent(state, 'acb', selection(2), { now: 100 });
    state = updateContent(state, 'dacb', selection(1), { now: 200 });
    expect(undo(state).content).toBe('acb');
    expect(undo(undo(state)).content).toBe('ab');

    let slow = createEditorState('');
    slow = updateContent(slow, 'a', selection(1), { now: 100 });
    slow = updateContent(slow, 'ab', selection(2), { now: 2_000 });
    expect(undo(slow).content).toBe('a');
  });

  it('coalesces a sequence of single grapheme emoji inputs', () => {
    const family = '👨‍👩‍👧‍👦';
    let state = createEditorState('');
    state = updateContent(state, 'a', selection(1), { now: 100 });
    state = updateContent(state, 'a' + family, selection(1 + family.length), { now: 200 });
    expect(undo(state).content).toBe('');
  });

  it('records formatting as a separate undoable change', () => {
    const initial = createEditorState('hello world');
    const formatted = applyFormat(initial, 'bold', selection(6, 11));
    expect(formatted.content).toBe('hello **world**');
    expect(undo(formatted)).toMatchObject({ content: 'hello world', selection: selection(11) });
    expect(redo(formatted).content).toBe('hello **world**');
    expect(undo(initial).content).toBe('hello world');
  });

  it('does not mutate the previous state', () => {
    const initial = createEditorState('hello');
    const changed = updateContent(initial, 'hello!', selection(6));
    const formatted = applyFormat(changed, 'italic', selection(0, 5));
    expect(initial.content).toBe('hello');
    expect(changed.content).toBe('hello!');
    expect(formatted.content).toBe('*hello*!');
  });
});

describe('inline formatting', () => {
  it.each([
    ['bold', '**hello**'],
    ['italic', '*hello*'],
    ['strike', '~~hello~~'],
    ['inlineCode', '`hello`'],
  ] as const)('formats only the selected text with %s', (format, expected) => {
    const state = createEditorState('say hello now');
    const result = applyFormat(state, format, selection(4, 9));
    expect(result.content).toBe(`say ${expected} now`);
    expect(result.selection.start).toBe(4 + expected.indexOf('hello'));
    expect(result.selection.end).toBe(result.selection.start + 5);
  });

  it('formats selected text as a link with a supplied URL', () => {
    const state = createEditorState(' Rypora ');
    const result = applyFormat(state, 'link', selection(1, 7), { linkUrl: 'https://example.com' });
    expect(result.content).toBe(' [Rypora](https://example.com) ');
    expect(result.selection).toEqual(selection(2, 8));
  });

  it('toggles existing inline markup without duplicating it', () => {
    const state = createEditorState('a **bold** z');
    expect(applyFormat(state, 'bold', selection(4, 8)).content).toBe('a bold z');
    expect(applyFormat(state, 'bold', selection(2, 10)).content).toBe('a bold z');
    expect(applyFormat(state, 'bold', selection(3, 7)).content).toBe('a bold z');
  });

  it('does not pair closing and opening markers across unselected text', () => {
    const state = createEditorState('a **one** gap **two** z');
    expect(applyFormat(state, 'bold', selection(10, 13)).content).toBe('a **one** **gap** **two** z');
  });

  it('inserts a useful placeholder and caret when there is no selection', () => {
    expect(applyFormat(createEditorState(''), 'bold').content).toBe('****');
    expect(applyFormat(createEditorState(''), 'bold').selection).toEqual(selection(2));
    expect(applyFormat(createEditorState(''), 'link').content).toBe('[链接文本](https://)');
    expect(applyFormat(createEditorState(''), 'link').selection).toEqual(selection(1, 5));
  });
});

describe('block formatting', () => {
  it('quotes every touched line and leaves unselected lines alone', () => {
    const state = createEditorState('before\none\ntwo\nafter');
    const result = applyFormat(state, 'quote', selection(7, 14));
    expect(result.content).toBe('before\n> one\n> two\nafter');
    expect(applyFormat(result, 'quote', result.selection).content).toBe(state.content);
  });

  it.each([
    ['bullet', '- one\n- two'],
    ['ordered', '1. one\n2. two'],
    ['task', '- [ ] one\n- [ ] two'],
  ] as const)('applies %s to each selected line', (format, expected) => {
    const state = createEditorState('one\ntwo');
    expect(applyFormat(state, format, selection(0, 7)).content).toBe(expected);
  });

  it('supports heading levels and toggles an existing heading', () => {
    const state = createEditorState('intro\nTitle\nend');
    const result = applyFormat(state, 'heading', selection(6, 11), { headingLevel: 3 });
    expect(result.content).toBe('intro\n### Title\nend');
    expect(applyFormat(state, 'heading', selection(6, 11), 2).content).toBe('intro\n## Title\nend');
    expect(applyFormat(result, 'heading', selection(6, 15), { headingLevel: 3 }).content).toBe(state.content);
  });

  it('wraps a code-block selection and inserts a block at an empty caret', () => {
    const state = createEditorState('before\nconst x = 1;\nafter');
    expect(applyFormat(state, 'codeBlock', selection(7, 19)).content).toBe('before\n```\nconst x = 1;\n```\nafter');
    expect(applyFormat(createEditorState(''), 'codeBlock').content).toBe('```\n\n```');
    expect(applyFormat(state, 'codeBlock', selection(7, 12)).content).toBe('before\n```\nconst x = 1;\n```\nafter');
  });

  it('creates a Markdown table and a horizontal rule', () => {
    const table = applyFormat(createEditorState(''), 'table', selection(0), { columns: 2, rows: 2 });
    expect(table.content).toContain('| Header | Header |');
    expect(table.content).toContain('| --- | --- |');
    expect(table.content.match(/\| --- \| --- \|/g)).toHaveLength(1);

    expect(applyFormat(createEditorState('above\nbelow'), 'hr', selection(6, 11)).content).toBe('above\n---\nbelow');
    expect(applyFormat(createEditorState('abc'), 'hr', selection(3)).content).toBe('abc\n---');
  });
});

describe('find and replace', () => {
  it('finds literal matches with case-sensitive and case-insensitive options', () => {
    const content = 'a.b A.B a.b';
    expect(findMatches(content, 'a.b', { caseSensitive: true })).toHaveLength(2);
    expect(findMatches(content, 'a.b')).toHaveLength(3);
    expect(findMatches(content, 'a.b', { caseSensitive: false })).toHaveLength(3);
    expect(findMatches(content, 'a.b', { wholeWord: true })).toHaveLength(3);
    expect(findMatches(content, '')).toEqual([]);
  });

  it('replaces all or one occurrence and treats replacement text literally', () => {
    expect(replaceAll('a a A', 'a', '$& x', { caseSensitive: true })).toEqual({ content: '$& x $& x A', count: 2 });
    expect(replaceAll('a a A', 'a', 'x')).toEqual({ content: 'x x x', count: 3 });
    expect(replaceOne('one two one', 'one', '1', { occurrence: 1 })).toEqual({ content: 'one two 1', count: 1 });
    expect(replaceOne('one two one', 'missing', 'x')).toEqual({ content: 'one two one', count: 0 });
  });

  it('cycles match indices in both directions', () => {
    expect(cycleMatchIndex(0, 3, 1)).toBe(1);
    expect(cycleMatchIndex(2, 3, 1)).toBe(0);
    expect(cycleMatchIndex(0, 3, -1)).toBe(2);
    expect(cycleMatchIndex(0, 0, 1)).toBe(-1);
  });
});

describe('document statistics, cursor, and headings', () => {
  it('counts CJK words and Unicode code points, including emoji', () => {
    expect(documentStats('你好，world 😀!')).toMatchObject({
      words: 3,
      characters: 11,
      charactersWithoutSpaces: 10,
      emoji: 1,
      lines: 1,
    });
    expect(documentStats('中文\r\nsecond')).toMatchObject({ words: 3, lines: 2 });
    expect(documentStats('').words).toBe(0);
  });

  it('reports one-based Unicode Ln/Col and clamps out-of-range offsets', () => {
    const content = '你😀\nabc';
    expect(getCursorPosition(content, 3)).toEqual({ line: 1, column: 3 });
    expect(getCursorPosition(content, 4)).toEqual({ line: 2, column: 1 });
    expect(getCursorPosition(content, 7)).toEqual({ line: 2, column: 4 });
    expect(getCursorPosition(content, 100)).toEqual({ line: 2, column: 4 });
    expect(getCursorPosition('a\r\nb', 3)).toEqual({ line: 2, column: 1 });
  });

  it('extracts headings outside code fences and jumps by stable id', () => {
    const content = '# 标题\n\n```md\n# ignored\n```\n\n## 标题\n\nSub\n===\n';
    const headings = extractHeadings(content);
    expect(headings.map(({ level, text }) => ({ level, text }))).toEqual([
      { level: 1, text: '标题' },
      { level: 2, text: '标题' },
      { level: 1, text: 'Sub' },
    ]);
    expect(new Set(headings.map((heading) => heading.id)).size).toBe(3);
    expect(headings[1].id).toBe('标题-2');
    expect(jumpToHeading(content, headings[1].id)).toEqual(selection(content.indexOf('## 标题')));
    expect(headingAtOffset(content, headings[2].offset)?.text).toBe('Sub');
    expect(jumpToHeading(content, 'missing')).toBeNull();
  });

  it('keeps heading offsets correct with CRLF input', () => {
    const content = '# A\r\n\r\n## B';
    const headings = extractHeadings(content);
    expect(headings[1].offset).toBe(content.indexOf('## B'));
    expect(jumpToHeading(content, headings[1].id)).toEqual(selection(content.indexOf('## B')));
  });

  it('includes headings inside blockquotes, matching the rendered HTML', () => {
    const content = '# 标题\n\n> ## 引用小节\n\n> > ### 嵌套引用\n\n正文\n';
    const headings = extractHeadings(content);

    // Rendered HTML contains these as <h2>/<h3> inside <blockquote>, so the
    // outline has to list them too; otherwise every outline index after a quoted
    // heading points at the wrong block.
    expect(headings.map(({ level, text }) => ({ level, text }))).toEqual([
      { level: 1, text: '标题' },
      { level: 2, text: '引用小节' },
      { level: 3, text: '嵌套引用' },
    ]);
    expect(headings[1].line).toBe(3);
  });

  it('does not treat headings inside a blockquoted code fence as headings', () => {
    const content = '> ```md\n> # not a heading\n> ```\n\n# 真标题\n';
    expect(extractHeadings(content).map((heading) => heading.text)).toEqual(['真标题']);
  });
});
