import type { DocumentInfo, SaveStatus } from './types';

export interface EditorSelection {
  start: number;
  end: number;
}

export type FormatType =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'inlineCode'
  | 'link'
  | 'quote'
  | 'bullet'
  | 'ordered'
  | 'task'
  | 'heading'
  | 'codeBlock'
  | 'table'
  | 'hr';

export interface FormatOptions {
  headingLevel?: number;
  linkUrl?: string;
  rows?: number;
  columns?: number;
}

export interface UpdateOptions {
  now?: number;
  mergeWindow?: number;
  selectionEdit?: boolean;
}

type EditKind = 'insert' | 'delete' | 'replace';

interface EditMarker {
  kind: EditKind;
  start: number;
  end: number;
  timestamp: number;
}

interface HistoryEntry {
  content: string;
  selection: EditorSelection;
}

export interface EditorState {
  content: string;
  selection: EditorSelection;
  document: DocumentInfo | null;
  revision: number;
  savedRevision: number;
  saveStatus: SaveStatus;
  history: {
    past: HistoryEntry[];
    future: HistoryEntry[];
    lastEdit: EditMarker | null;
  };
}

const HISTORY_LIMIT = 100;
const DEFAULT_MERGE_WINDOW = 1_000;

export function createEditorState(content = '', document: DocumentInfo | null = null): EditorState {
  const initialContent = document?.content ?? content;
  return {
    content: initialContent,
    selection: { start: initialContent.length, end: initialContent.length },
    document,
    revision: 0,
    savedRevision: 0,
    saveStatus: 'saved',
    history: { past: [], future: [], lastEdit: null },
  };
}

export function normalizeSelection(selection: EditorSelection, contentLength: number): EditorSelection {
  const start = Math.max(0, Math.min(contentLength, Math.trunc(selection.start)));
  const end = Math.max(0, Math.min(contentLength, Math.trunc(selection.end)));
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

function contentChange(previous: string, next: string): EditMarker & {
  insertedLength: number;
  removedLength: number;
  insertedText: string;
  removedText: string;
} {
  if (next.startsWith(previous)) {
    const insertedLength = next.length - previous.length;
    return {
      kind: 'insert',
      start: previous.length,
      end: next.length,
      timestamp: 0,
      insertedLength,
      removedLength: 0,
      insertedText: next.slice(previous.length),
      removedText: '',
    };
  }
  if (previous.startsWith(next)) {
    const removedLength = previous.length - next.length;
    return {
      kind: 'delete',
      start: next.length,
      end: next.length,
      timestamp: 0,
      insertedLength: 0,
      removedLength,
      insertedText: '',
      removedText: previous.slice(next.length),
    };
  }
  let start = 0;
  const sharedLimit = Math.min(previous.length, next.length);
  while (start < sharedLimit && previous[start] === next[start]) start += 1;

  let suffix = 0;
  while (
    suffix < sharedLimit - start &&
    previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) suffix += 1;

  const removedLength = previous.length - start - suffix;
  const insertedLength = next.length - start - suffix;
  return {
    kind: insertedLength > 0 && removedLength > 0 ? 'replace' : insertedLength > 0 ? 'insert' : 'delete',
    start,
    end: start + insertedLength,
    timestamp: 0,
    insertedLength,
    removedLength,
    insertedText: next.slice(start, start + insertedLength),
    removedText: previous.slice(start, start + removedLength),
  };
}

function shouldMerge(previous: EditMarker | null, change: ReturnType<typeof contentChange>, now: number, window: number): boolean {
  if (!previous || previous.kind !== change.kind || now < previous.timestamp || now - previous.timestamp > window) return false;
  if (change.kind === 'insert') {
    return graphemes(change.insertedText).length === 1 && change.start === previous.end;
  }
  if (change.kind === 'delete') {
    return graphemes(change.removedText).length === 1 && (
      change.start === previous.end ||
      change.start + change.removedLength === previous.start
    );
  }
  return false;
}

function rememberEdit(state: EditorState, content: string, selection: EditorSelection, change: ReturnType<typeof contentChange>, now: number, mergeWindow: number): EditorState {
  const merge = shouldMerge(state.history.lastEdit, change, now, mergeWindow);
  const lastEdit: EditMarker = merge
    ? {
        kind: change.kind,
        start: Math.min(state.history.lastEdit!.start, change.start),
        end: Math.max(state.history.lastEdit!.end, change.end),
        timestamp: now,
      }
    : { kind: change.kind, start: change.start, end: change.end, timestamp: now };

  const past = merge
    ? state.history.past
    : [...state.history.past, { content: state.content, selection: state.selection }].slice(-HISTORY_LIMIT);

  return {
    ...state,
    content,
    selection,
    revision: state.revision + 1,
    saveStatus: 'unsaved',
    history: { past, future: [], lastEdit },
  };
}

export function updateContent(
  state: EditorState,
  content: string,
  selection?: EditorSelection,
  options: UpdateOptions = {},
): EditorState {
  if (content === state.content) {
    return { ...state, selection: normalizeSelection(selection ?? state.selection, content.length) };
  }
  if (options.selectionEdit && selection) {
    const nextSelection = normalizeSelection(selection, content.length);
    const removedLength = state.selection.end - state.selection.start;
    const insertedLength = content.length - state.content.length + removedLength;
    const start = state.selection.start;
    const end = start + insertedLength;
    if (
      insertedLength >= 0 &&
      nextSelection.start >= start &&
      nextSelection.end <= end &&
      content.length === state.content.length - removedLength + insertedLength
    ) {
      return rememberEdit(
        state,
        content,
        nextSelection,
        {
          kind: insertedLength > 0 && removedLength > 0 ? 'replace' : insertedLength > 0 ? 'insert' : 'delete',
          start,
          end,
          timestamp: 0,
          insertedLength,
          removedLength,
          insertedText: content.slice(start, end),
          removedText: state.content.slice(start, start + removedLength),
        },
        options.now ?? Date.now(),
        options.mergeWindow ?? DEFAULT_MERGE_WINDOW,
      );
    }
  }
  const change = contentChange(state.content, content);
  const nextSelection = normalizeSelection(
    selection ?? { start: change.start + change.insertedLength, end: change.start + change.insertedLength },
    content.length,
  );
  return rememberEdit(
    state,
    content,
    nextSelection,
    change,
    options.now ?? Date.now(),
    options.mergeWindow ?? DEFAULT_MERGE_WINDOW,
  );
}

/**
 * Apply content that originated outside the built-in history.
 *
 * Source mode is backed by CodeMirror, which owns undo/redo; mirroring its text
 * here must advance the revision (so dirty/save tracking still works) without
 * recording a second undo entry.
 */
export function applyExternalContent(state: EditorState, content: string): EditorState {
  if (content === state.content) return state;
  return {
    ...state,
    content,
    revision: state.revision + 1,
    saveStatus: 'unsaved',
    history: { past: [], future: [], lastEdit: null },
  };
}

export function completeSave(state: EditorState, savedRevision: number): EditorState {
  if (state.revision !== savedRevision) return { ...state, saveStatus: 'unsaved' };
  return { ...state, savedRevision, saveStatus: 'saved' };
}

export function isEditorDirty(state: EditorState): boolean {
  return state.saveStatus !== 'saved' || state.revision !== state.savedRevision;
}

export function canUndo(state: EditorState): boolean {
  return state.history.past.length > 0;
}

export function canRedo(state: EditorState): boolean {
  return state.history.future.length > 0;
}

export function undo(state: EditorState): EditorState {
  const previous = state.history.past.at(-1);
  if (!previous) return state;
  return {
    ...state,
    content: previous.content,
    selection: normalizeSelection(previous.selection, previous.content.length),
    revision: state.revision + 1,
    saveStatus: 'unsaved',
    history: {
      past: state.history.past.slice(0, -1),
      future: [{ content: state.content, selection: state.selection }, ...state.history.future],
      lastEdit: null,
    },
  };
}

export function redo(state: EditorState): EditorState {
  const next = state.history.future[0];
  if (!next) return state;
  return {
    ...state,
    content: next.content,
    selection: normalizeSelection(next.selection, next.content.length),
    revision: state.revision + 1,
    saveStatus: 'unsaved',
    history: {
      past: [...state.history.past, { content: state.content, selection: state.selection }].slice(-HISTORY_LIMIT),
      future: state.history.future.slice(1),
      lastEdit: null,
    },
  };
}

function commitFormat(state: EditorState, content: string, selection: EditorSelection): EditorState {
  if (content === state.content) return { ...state, selection };
  return {
    ...state,
    content,
    selection,
    revision: state.revision + 1,
    saveStatus: 'unsaved',
    history: {
      past: [...state.history.past, { content: state.content, selection: state.selection }].slice(-HISTORY_LIMIT),
      future: [],
      lastEdit: null,
    },
  };
}

function wrappedRange(content: string, selection: EditorSelection, marker: string): { start: number; end: number } | null {
  const { start, end } = selection;
  if (start >= marker.length && content.slice(start - marker.length, start) === marker && content.slice(end, end + marker.length) === marker) {
    return { start: start - marker.length, end: end + marker.length };
  }
  if (end - start >= marker.length * 2 && content.slice(start, start + marker.length) === marker && content.slice(end - marker.length, end) === marker) {
    return { start, end };
  }

  const innerStart = start - marker.length;
  const innerEnd = end + marker.length;
  if (
    innerStart >= 0 &&
    content.slice(innerStart, start) === marker &&
    content.slice(end, innerEnd) === marker &&
    (marker !== '*' || (content[innerStart - 1] !== '*' && content[innerEnd] !== '*'))
  ) {
    return { start: innerStart, end: innerEnd };
  }

  let searchFrom = 0;
  while (searchFrom < content.length) {
    const open = content.indexOf(marker, searchFrom);
    if (open === -1) break;
    const close = content.indexOf(marker, open + marker.length);
    if (close === -1) break;
    if (selection.start >= open && selection.end <= close + marker.length) {
      const validSingleMarker = marker !== '*' || (content[open - 1] !== '*' && content[close + marker.length] !== '*');
      if (validSingleMarker) return { start: open, end: close + marker.length };
    }
    searchFrom = close + marker.length;
  }
  return null;
}

function applyInline(state: EditorState, format: 'bold' | 'italic' | 'strike' | 'inlineCode' | 'link', rawSelection: EditorSelection, options: FormatOptions): EditorState {
  const selection = normalizeSelection(rawSelection, state.content.length);
  const markers = { bold: '**', italic: '*', strike: '~~', inlineCode: '`', link: '' } as const;
  const marker = markers[format];
  const content = state.content;

  if (format === 'link') {
    const selected = content.slice(selection.start, selection.end);
    const wrapped = /^\[([^\]]*)\]\(([^)]*)\)$/.exec(selected);
    if (wrapped) {
      return commitFormat(state, content.slice(0, selection.start) + wrapped[1] + content.slice(selection.end), {
        start: selection.start,
        end: selection.start + wrapped[1].length,
      });
    }
    if (selection.start > 0 && selection.end < content.length && content[selection.start - 1] === '[' && content[selection.end] === '](') {
      const close = content.indexOf(')', selection.end + 2);
      if (close !== -1) {
        return commitFormat(state, content.slice(0, selection.start - 1) + selected + content.slice(close + 1), {
          start: selection.start - 1,
          end: selection.end - 1,
        });
      }
    }
    const text = selected || '链接文本';
    const url = options.linkUrl ?? 'https://';
    const replacement = `[${text}](${url})`;
    const innerStart = selection.start + 1;
    return commitFormat(state, content.slice(0, selection.start) + replacement + content.slice(selection.end), {
      start: innerStart,
      end: innerStart + text.length,
    });
  }

  const existing = wrappedRange(content, selection, marker);
  if (existing) {
    const inner = content.slice(existing.start + marker.length, existing.end - marker.length);
    return commitFormat(state, content.slice(0, existing.start) + inner + content.slice(existing.end), {
      start: existing.start,
      end: existing.start + inner.length,
    });
  }

  let delimiter: string = marker;
  if (format === 'inlineCode' && content.slice(selection.start, selection.end).includes('`')) delimiter = '``';
  const selected = content.slice(selection.start, selection.end);
  const replacement = delimiter + selected + delimiter;
  return commitFormat(state, content.slice(0, selection.start) + replacement + content.slice(selection.end), {
    start: selection.start + delimiter.length,
    end: selection.start + delimiter.length + selected.length,
  });
}

function touchedLineRange(content: string, selection: EditorSelection): { start: number; end: number } {
  const effectiveEnd = selection.end > selection.start && content[selection.end - 1] === '\n' ? selection.end - 1 : selection.end;
  return {
    start: content.lastIndexOf('\n', selection.start - 1) + 1,
    end: content.indexOf('\n', effectiveEnd) === -1 ? content.length : content.indexOf('\n', effectiveEnd),
  };
}

function applyLinePrefix(state: EditorState, format: 'quote' | 'bullet' | 'ordered' | 'task', rawSelection: EditorSelection): EditorState {
  const content = state.content;
  const selection = normalizeSelection(rawSelection, content.length);
  const range = touchedLineRange(content, selection);
  const lines = content.slice(range.start, range.end).split('\n');
  const patterns = {
    quote: /^>\s?/,
    bullet: /^\s*[-+*]\s+/,
    ordered: /^\s*\d+[.)]\s+/,
    task: /^\s*[-+*]\s+\[[ xX]\]\s+/,
  } as const;
  const pattern = patterns[format];
  const remove = lines.every((line) => pattern.test(line));
  const transformed = lines.map((line, index) => {
    if (remove) return line.replace(pattern, '');
    if (format === 'quote') return `> ${line}`;
    if (format === 'ordered') return `${index + 1}. ${line}`;
    if (format === 'task') return `- [ ] ${line}`;
    return `- ${line}`;
  });
  const replacement = transformed.join('\n');
  const first = transformed[0] ?? '';
  const last = transformed.at(-1) ?? '';
  const oldFirst = lines[0] ?? '';
  const oldLast = lines.at(-1) ?? '';
  return commitFormat(state, content.slice(0, range.start) + replacement + content.slice(range.end), {
    start: range.start + first.length - oldFirst.length,
    end: range.start + replacement.length - (last.length - oldLast.length),
  });
}

function applyHeading(state: EditorState, rawSelection: EditorSelection, level: number): EditorState {
  const content = state.content;
  const selection = normalizeSelection(rawSelection, content.length);
  const range = touchedLineRange(content, selection);
  const lines = content.slice(range.start, range.end).split('\n');
  const headingPattern = /^#{1,6}\s+/;
  const remove = lines.every((line) => headingPattern.exec(line)?.[0].length === level + 1);
  const transformed = lines.map((line) => {
    const plain = line.replace(headingPattern, '');
    return remove ? plain : `${'#'.repeat(level)} ${plain}`;
  });
  const replacement = transformed.join('\n');
  const firstDelta = transformed[0].length - lines[0].length;
  const lastDelta = transformed.at(-1)!.length - lines.at(-1)!.length;
  return commitFormat(state, content.slice(0, range.start) + replacement + content.slice(range.end), {
    start: Math.max(range.start, range.start + firstDelta),
    end: range.start + replacement.length - lastDelta,
  });
}

function applyCodeBlock(state: EditorState, rawSelection: EditorSelection): EditorState {
  const selection = normalizeSelection(rawSelection, state.content.length);
  const range = selection.start === selection.end
    ? { start: selection.start, end: selection.end }
    : touchedLineRange(state.content, selection);
  const inner = state.content.slice(range.start, range.end);
  const replacement = `\`\`\`\n${inner}\n\`\`\``;
  return commitFormat(state, state.content.slice(0, range.start) + replacement + state.content.slice(range.end), {
    start: range.start + 4,
    end: range.start + 4 + inner.length,
  });
}

function applyTable(state: EditorState, rawSelection: EditorSelection, options: FormatOptions): EditorState {
  const selection = normalizeSelection(rawSelection, state.content.length);
  const selected = state.content.slice(selection.start, selection.end);
  const selectedRows = selected ? selected.split(/\r?\n/).map((row) => row.split('|').map((cell) => cell.trim()).filter(Boolean)) : [];
  const columns = Math.max(1, Math.min(12, Math.trunc(options.columns ?? Math.max(2, ...selectedRows.map((row) => row.length)))));
  const rows = Math.max(1, Math.min(50, Math.trunc(options.rows ?? Math.max(2, selectedRows.length))));
  const headers = Array.from({ length: columns }, (_, index) => selectedRows[0]?.[index] || 'Header');
  const lines = [
    `| ${headers.join(' | ')} |`,
    `| ${Array.from({ length: columns }, () => '---').join(' | ')} |`,
  ];
  for (let row = 1; row <= rows; row += 1) {
    lines.push(`| ${Array.from({ length: columns }, (_, column) => selectedRows[row]?.[column] ?? '').join(' | ')} |`);
  }
  return commitFormat(state, state.content.slice(0, selection.start) + lines.join('\n') + state.content.slice(selection.end), {
    start: selection.start,
    end: selection.start + lines.join('\n').length,
  });
}

function applyHorizontalRule(state: EditorState, rawSelection: EditorSelection): EditorState {
  const content = state.content;
  const selection = normalizeSelection(rawSelection, content.length);
  const lineStart = content.lastIndexOf('\n', selection.start - 1) + 1;
  const atDocumentEnd = selection.start === content.length;
  const insertionStart = atDocumentEnd ? content.length : lineStart;
  const prefix = atDocumentEnd && content.length > 0 && !content.endsWith('\n') ? '\n' : '';
  const suffix = atDocumentEnd ? '' : '\n';
  const ruleStart = insertionStart + prefix.length;
  return commitFormat(state, content.slice(0, insertionStart) + prefix + '---' + suffix + content.slice(insertionStart), {
    start: ruleStart,
    end: ruleStart + 3,
  });
}

export function applyFormat(
  state: EditorState,
  format: FormatType,
  rawSelection: EditorSelection = state.selection,
  options: FormatOptions | number = {},
): EditorState {
  const resolved = typeof options === 'number' ? { headingLevel: options } : options;
  if (format === 'bold' || format === 'italic' || format === 'strike' || format === 'inlineCode' || format === 'link') {
    return applyInline(state, format, rawSelection, resolved);
  }
  if (format === 'quote' || format === 'bullet' || format === 'ordered' || format === 'task') {
    return applyLinePrefix(state, format, rawSelection);
  }
  if (format === 'heading') return applyHeading(state, rawSelection, Math.max(1, Math.min(6, Math.trunc(resolved.headingLevel ?? 1))));
  if (format === 'codeBlock') return applyCodeBlock(state, rawSelection);
  if (format === 'table') return applyTable(state, rawSelection, resolved);
  return applyHorizontalRule(state, rawSelection);
}

export interface FindOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

export interface FindMatch extends EditorSelection {
  text: string;
  index: number;
}

function matchPattern(query: string, options: FindOptions): RegExp {
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundary = options.wholeWord ? '(?<![\\p{L}\\p{N}_])(?:' + escaped + ')(?![\\p{L}\\p{N}_])' : escaped;
  return new RegExp(boundary, options.caseSensitive ? 'gu' : 'giu');
}

export function findMatches(content: string, query: string, options: FindOptions = {}): FindMatch[] {
  if (!query) return [];
  const pattern = matchPattern(query, options);
  return Array.from(content.matchAll(pattern), (match, index) => ({
    start: match.index!,
    end: match.index! + match[0].length,
    text: match[0],
    index,
  }));
}

export interface ReplaceOptions extends FindOptions {
  occurrence?: number;
}

export interface ReplaceResult {
  content: string;
  count: number;
}

export function replaceAll(content: string, query: string, replacement: string, options: FindOptions = {}): ReplaceResult {
  const matches = findMatches(content, query, options);
  if (matches.length === 0) return { content, count: 0 };
  let result = '';
  let cursor = 0;
  for (const match of matches) {
    result += content.slice(cursor, match.start) + replacement;
    cursor = match.end;
  }
  return { content: result + content.slice(cursor), count: matches.length };
}

export function replaceOne(content: string, query: string, replacement: string, options: ReplaceOptions = {}): ReplaceResult {
  const matches = findMatches(content, query, options);
  const match = matches[options.occurrence ?? 0];
  if (!match) return { content, count: 0 };
  return {
    content: content.slice(0, match.start) + replacement + content.slice(match.end),
    count: 1,
  };
}

export function cycleMatchIndex(currentIndex: number, total: number, direction = 1): number {
  if (total <= 0) return -1;
  return ((currentIndex + direction) % total + total) % total;
}

export interface DocumentStats {
  words: number;
  characters: number;
  charactersWithoutSpaces: number;
  emoji: number;
  lines: number;
  paragraphs: number;
  readingMinutes: number;
}

function graphemes(value: string): string[] {
  if ('Segmenter' in Intl) return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value), (part) => part.segment);
  return Array.from(value);
}

export function documentStats(content: string, options: { approximate?: boolean } = {}): DocumentStats {
  const words = content.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  const lines = content.split(/\r\n|\r|\n/).length;
  const paragraphs = content.split(/\r?\n\s*\r?\n/).filter((paragraph) => paragraph.trim()).length;
  const readingMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 300));
  if (options.approximate) {
    const characters = Array.from(content).length;
    return {
      words,
      characters,
      charactersWithoutSpaces: (content.match(/[^\s]/gu) ?? []).length,
      emoji: 0,
      lines,
      paragraphs,
      readingMinutes,
    };
  }
  const characters = graphemes(content);
  return {
    words,
    characters: characters.length,
    charactersWithoutSpaces: characters.filter((character) => !/\s/u.test(character)).length,
    emoji: characters.filter((character) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(character)).length,
    lines,
    paragraphs,
    readingMinutes,
  };
}

export interface CursorPosition {
  line: number;
  column: number;
}

export function getCursorPosition(content: string, offset: number): CursorPosition {
  const clamped = Math.max(0, Math.min(content.length, Math.trunc(offset)));
  const before = content.slice(0, clamped);
  const lastLineBreak = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r'));
  return {
    line: (before.match(/\r\n|\r|\n/g)?.length ?? 0) + 1,
    column: graphemes(before.slice(lastLineBreak + 1)).length + 1,
  };
}

export interface Heading {
  id: string;
  slug: string;
  text: string;
  level: number;
  line: number;
  offset: number;
}

function plainInline(value: string): string {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[`*_~]/g, '')
    .replace(/\\([\\`*_[\]{}()#+\-.!>])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugify(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-') || 'section';
}

/**
 * Strip leading blockquote markers so `> ## title` is scanned like `## title`.
 *
 * Rendered HTML contains those headings (inside `<blockquote>`), so the section
 * heading counts include them. Leaving them out of the outline made the outline
 * and the rendered document disagree by one entry per quoted heading, and that
 * drift accumulated: outline clicks landed further and further from their target.
 */
function stripBlockquotePrefix(line: string): string {
  return line.replace(/^(?: {0,3}>[ \t]?)+/, '');
}

export function extractHeadings(content: string): Heading[] {
  const lines = content.split(/\r\n|\r|\n/);
  const offsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    offsets.push(offset);
    const newlineLength = content[offset + line.length] === '\r' && content[offset + line.length + 1] === '\n' ? 2 : 1;
    offset += line.length + newlineLength;
  }

  const headings: Heading[] = [];
  const slugs = new Map<string, number>();
  let fence: { character: string; length: number } | null = null;
  const add = (text: string, level: number, lineIndex: number) => {
    const plain = plainInline(text);
    const baseSlug = slugify(plain);
    const count = (slugs.get(baseSlug) ?? 0) + 1;
    slugs.set(baseSlug, count);
    headings.push({
      id: count === 1 ? baseSlug : `${baseSlug}-${count}`,
      slug: baseSlug,
      text: plain,
      level,
      line: lineIndex + 1,
      offset: offsets[lineIndex],
    });
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = stripBlockquotePrefix(lines[index]);
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence.character && fenceMatch[1].length >= fence.length && /^[\s`~]*$/.test(line)) fence = null;
      continue;
    }
    if (fenceMatch) {
      fence = { character: fenceMatch[1][0], length: fenceMatch[1].length };
      continue;
    }

    const atx = /^ {0,3}(#{1,6})(?:[\t ]+|$)(.*)$/.exec(line);
    if (atx) {
      add(atx[2].replace(/[\t ]+#+[\t ]*$/, '').trim(), atx[1].length, index);
      continue;
    }
    if (
      line.trim() &&
      index + 1 < lines.length &&
      /^ {0,3}(=+|-+)[\t ]*$/.test(stripBlockquotePrefix(lines[index + 1]))
    ) {
      add(line.trim(), stripBlockquotePrefix(lines[index + 1]).trim()[0] === '=' ? 1 : 2, index);
      index += 1;
    }
  }
  return headings;
}

export function jumpToHeading(content: string, heading: Heading | string | number): EditorSelection | null {
  const headings = extractHeadings(content);
  const target = typeof heading === 'number'
    ? headings[heading]
    : typeof heading === 'string'
      ? headings.find((entry) => entry.id === heading || entry.slug === heading)
      : headings.find((entry) => entry.id === heading.id);
  return target ? { start: target.offset, end: target.offset } : null;
}

export function headingAtOffset(content: string, offset: number): Heading | null {
  const headings = extractHeadings(content);
  for (let index = headings.length - 1; index >= 0; index -= 1) {
    if (headings[index].offset <= offset) return headings[index];
  }
  return null;
}
