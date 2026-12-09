<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import CodeMirrorEditor from './CodeMirrorEditor.svelte';
  import VirtualReader from './VirtualReader.svelte';
  import type { DocumentSection } from '../lib/markdown';
  import type { EditorMode } from '../lib/types';
  const dispatch = createEventDispatcher<{
    input: { value: string; start: number; end: number };
    select: { start: number; end: number };
    cursor: { line: number; column: number };
    drop: { file: File };
    history: { canUndo: boolean; canRedo: boolean };
  }>();
  export let content = '';
  /** Rendered document sections; the reader virtualizes them on its own. */
  export let sections: DocumentSection[] = [];
  /** Outline slugs forwarded to the reader so mounted headings get anchor ids. */
  export let headings: { slug: string }[] = [];
  export let mode: EditorMode = 'source';
  /** Kept for layout parity with the reader; CodeMirror handles its own layout. */
  export let sourceReady = true;
  export let fontSize = 16;
  export let lineHeight = 1.6;
  export let spellCheck = false;
  export let wordWrap = true;
  let cm: CodeMirrorEditor;
  let reader: VirtualReader;

  function onCmChange(event: CustomEvent<{ value: string; start: number; end: number }>) {
    const { value, start, end } = event.detail;
    dispatch('input', { value, start, end });
  }

  function onCmSelection(event: CustomEvent<{ start: number; end: number; line: number; column: number }>) {
    const { start, end, line, column } = event.detail;
    dispatch('select', { start, end });
    dispatch('cursor', { line, column });
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (file) dispatch('drop', { file });
  }

  export function focusSelection(start: number, end = start) {
    cm?.focusRange(start, end);
  }
  export function scrollToLine(line: number) {
    cm?.scrollToLineNumber(line);
  }
  export function scrollToHeading(index: number, text?: string) {
    void reader?.revealHeading(index, text);
  }
  export function scrollPreviewToTop() {
    reader?.scrollToTop();
  }

  /** Latest document text, flushing any debounced mirror first. */
  export function getContent(): string {
    cm?.flush();
    return cm?.getValue() ?? content;
  }
  export function setContent(value: string, selection?: { start: number; end: number }) {
    cm?.setValue(value, selection);
  }
  export function insertText(text: string) {
    cm?.insertText(text);
  }
  export function undo() {
    return cm?.undoEdit() ?? false;
  }
  export function redo() {
    return cm?.redoEdit() ?? false;
  }
</script>

<div class="editor-workspace mode-{mode}" class:source-ready={sourceReady} style:--editor-font-size={`${fontSize}px`} style:--editor-line-height={lineHeight}>
  <section
    class="source-pane"
    aria-label="源码编辑区"
    inert={mode === 'read'}
    on:dragover|preventDefault
    on:drop={onDrop}
  >
    <CodeMirrorEditor
      bind:this={cm}
      {content}
      {fontSize}
      {lineHeight}
      {wordWrap}
      {spellCheck}
      on:change={onCmChange}
      on:selection={onCmSelection}
      on:history={(event) => dispatch('history', event.detail)}
    />
  </section>
  <VirtualReader bind:this={reader} {sections} {headings} enabled={mode === 'read'} inert={mode === 'source'} />
</div>
