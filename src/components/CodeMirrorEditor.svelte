<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import { Compartment, EditorState } from '@codemirror/state';
  import {
    EditorView,
    drawSelection,
    dropCursor,
    highlightActiveLine,
    highlightActiveLineGutter,
    highlightSpecialChars,
    keymap,
    lineNumbers,
    rectangularSelection
  } from '@codemirror/view';
  import {
    defaultKeymap,
    history,
    historyKeymap,
    indentWithTab,
    redo,
    redoDepth,
    undo,
    undoDepth
  } from '@codemirror/commands';
  import { markdown, markdownKeymap } from '@codemirror/lang-markdown';
  import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
  import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
  import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
  import { tags } from '@lezer/highlight';

  const dispatch = createEventDispatcher<{
    /** Full document text after it settled, for save/preview mirroring. */
    change: { value: string; start: number; end: number };
    /** Caret or selection moved. */
    selection: { start: number; end: number; line: number; column: number };
    /** Undo/redo availability changed. */
    history: { canUndo: boolean; canRedo: boolean };
  }>();

  export let content = '';
  export let fontSize = 16;
  export let lineHeight = 1.6;
  export let wordWrap = true;
  export let spellCheck = false;

  let host: HTMLElement;
  let view: EditorView | null = null;

  /** Value the view is known to hold, so external writes can be detected without
   *  stringifying a multi-megabyte document on every keystroke. */
  let applied = '';
  let docDirty = false;
  let emitTimer: ReturnType<typeof setTimeout> | null = null;

  const themeCompartment = new Compartment();
  const wrapCompartment = new Compartment();
  const attrsCompartment = new Compartment();

  const highlightStyle = HighlightStyle.define([
    { tag: tags.heading1, fontWeight: '700', fontSize: '1.3em' },
    { tag: tags.heading2, fontWeight: '700', fontSize: '1.18em' },
    { tag: tags.heading3, fontWeight: '650', fontSize: '1.08em' },
    { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '650' },
    { tag: tags.strong, fontWeight: '700' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strikethrough, textDecoration: 'line-through' },
    { tag: tags.link, color: 'var(--rp-accent)' },
    { tag: tags.url, color: 'var(--rp-text-muted)' },
    { tag: tags.monospace, color: 'var(--rp-accent)' },
    { tag: tags.quote, color: 'var(--rp-text-muted)', fontStyle: 'italic' },
    { tag: [tags.processingInstruction, tags.meta], color: 'var(--rp-text-muted)' },
    { tag: tags.comment, color: 'var(--rp-text-muted)' },
    { tag: tags.contentSeparator, color: 'var(--rp-text-muted)' }
  ]);

  const baseTheme = EditorView.theme({
    '&': {
      height: '100%',
      backgroundColor: 'transparent',
      color: 'var(--rp-text)',
      fontSize: 'var(--rp-cm-font-size, 16px)'
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      fontFamily: '"SFMono-Regular", Consolas, "Liberation Mono", monospace',
      lineHeight: 'var(--rp-cm-line-height, 1.6)',
      overflow: 'auto'
    },
    '.cm-content': { padding: '18px 0 80px', caretColor: 'var(--rp-accent)' },
    '.cm-line': { padding: '0 48px' },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: 'var(--rp-text-muted)',
      border: 'none',
      paddingTop: '18px',
      opacity: '0.7'
    },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 24px', minWidth: '48px' },
    '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--rp-accent) 6%, transparent)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--rp-text)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--rp-accent)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'color-mix(in srgb, var(--rp-accent) 24%, transparent)'
    },
    '.cm-panels': { backgroundColor: 'var(--rp-surface)', color: 'var(--rp-text)' },
    '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--rp-accent) 26%, transparent)' },
    '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--rp-accent) 14%, transparent)' }
  });

  const wrapExtension = (on: boolean) => (on ? EditorView.lineWrapping : []);

  function caretInfo(state: EditorState, offset: number) {
    const line = state.doc.lineAt(offset);
    return { line: line.number, column: offset - line.from + 1 };
  }

  function emitSelection(state: EditorState) {
    const selection = state.selection.main;
    const { line, column } = caretInfo(state, selection.head);
    dispatch('selection', { start: selection.from, end: selection.to, line, column });
  }

  function emitHistory(state: EditorState) {
    dispatch('history', { canUndo: undoDepth(state) > 0, canRedo: redoDepth(state) > 0 });
  }

  /** Mirror the document out on a trailing edge: stringifying 16 MB per keystroke
   *  is the whole cost this editor exists to avoid. */
  function scheduleEmit() {
    if (emitTimer) clearTimeout(emitTimer);
    emitTimer = setTimeout(() => {
      emitTimer = null;
      flush();
    }, 250);
  }

  export function flush() {
    if (!view || !docDirty) return;
    applied = view.state.doc.toString();
    docDirty = false;
    const selection = view.state.selection.main;
    dispatch('change', { value: applied, start: selection.from, end: selection.to });
  }

  export function getValue(): string {
    if (!view) return content;
    if (!docDirty) return applied;
    return view.state.doc.toString();
  }

  export function setValue(next: string, selection?: { start: number; end: number }) {
    if (!view) return;
    applied = next;
    docDirty = false;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: next },
      selection: selection ? { anchor: selection.start, head: selection.end } : undefined
    });
    emitHistory(view.state);
  }

  export function focusRange(start: number, end = start) {
    if (!view) return;
    view.dispatch({ selection: { anchor: start, head: end }, scrollIntoView: true });
    view.focus();
    emitSelection(view.state);
  }

  export function scrollToLineNumber(line: number) {
    if (!view) return;
    const clamped = Math.min(Math.max(1, line), view.state.doc.lines);
    const pos = view.state.doc.line(clamped).from;
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start' }) });
    view.focus();
    emitSelection(view.state);
  }

  export function insertText(text: string) {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length }
    });
    view.focus();
  }

  export function undoEdit() {
    if (!view) return false;
    const handled = undo(view);
    emitHistory(view.state);
    return handled;
  }

  export function redoEdit() {
    if (!view) return false;
    const handled = redo(view);
    emitHistory(view.state);
    return handled;
  }

  onMount(() => {
    applied = content;
    view = new EditorView({
      state: EditorState.create({
        doc: content,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          dropCursor(),
          EditorState.allowMultipleSelections.of(true),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          rectangularSelection(),
          EditorState.tabSize.of(2),
          attrsCompartment.of(EditorView.contentAttributes.of({ 'aria-label': 'Markdown 编辑器', spellcheck: String(spellCheck) })),
          syntaxHighlighting(highlightStyle),
          markdown(),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...markdownKeymap,
            indentWithTab
          ]),
          themeCompartment.of([baseTheme, EditorView.theme({ '&': { fontSize: `${fontSize}px` } })]),
          wrapCompartment.of(wrapExtension(wordWrap)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              docDirty = true;
              scheduleEmit();
            }
            if (update.docChanged || update.selectionSet) emitSelection(update.state);
            if (update.docChanged || update.transactions.length > 0) emitHistory(update.state);
          })
        ]
      }),
      parent: host
    });

    // Exposed for tests and debugging: the editor is contenteditable, so there is
    // no form value to set from the outside.
    (host as unknown as { __cmView?: EditorView }).__cmView = view;

    emitSelection(view.state);
    emitHistory(view.state);
    return () => {
      if (emitTimer) clearTimeout(emitTimer);
      view?.destroy();
      view = null;
    };
  });

  // Svelte 5 rejects block-scoped declarations inside `$:` blocks, so each
  // reactive trigger delegates to a plain function.
  function applyExternalContent(next: string) {
    if (!view) return;
    applied = next;
    docDirty = false;
    const selection = view.state.selection.main;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: next },
      selection: {
        anchor: Math.min(selection.from, next.length),
        head: Math.min(selection.to, next.length)
      }
    });
    emitHistory(view.state);
  }

  function applyTheme() {
    if (!view) return;
    view.dispatch({
      effects: themeCompartment.reconfigure([
        baseTheme,
        EditorView.theme({
          '&': { fontSize: `${fontSize}px` },
          '.cm-scroller': { lineHeight: String(lineHeight) }
        })
      ])
    });
  }

  function applyWrap() {
    if (!view) return;
    view.dispatch({ effects: wrapCompartment.reconfigure(wrapExtension(wordWrap)) });
  }

  function applyAttrs() {
    if (!view) return;
    view.dispatch({
      effects: attrsCompartment.reconfigure(
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown 编辑器', spellcheck: String(spellCheck) })
      )
    });
  }

  // External writes (open, toolbar undo, formatting) arrive as prop changes.
  // The `applied` guard skips the echo of our own edits.
  $: if (view && content !== applied) applyExternalContent(content);
  $: if (view) applyTheme();
  $: if (view) applyWrap();
  $: if (view) applyAttrs();
</script>

<div class="codemirror-host" bind:this={host}></div>
