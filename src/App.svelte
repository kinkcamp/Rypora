<script lang="ts">
  import { afterUpdate, onMount } from 'svelte';
  import Toolbar from './components/Toolbar.svelte';
  import Welcome from './components/Welcome.svelte';
  import Sidebar from './components/Sidebar.svelte';
  import Outline from './components/Outline.svelte';
  import EditorPane from './components/EditorPane.svelte';
  import FindBar from './components/FindBar.svelte';
  import SettingsDialog from './components/SettingsDialog.svelte';
  import AboutDialog from './components/AboutDialog.svelte';
  import StatusBar from './components/StatusBar.svelte';
  import RecoveryBanner from './components/RecoveryBanner.svelte';
  import LoadingOverlay from './components/LoadingOverlay.svelte';
  import {
    applyExternalContent,
    applyFormat,
    createEditorState,
    completeSave,
    documentStats,
    extractHeadings,
    findMatches,
    isEditorDirty,
    replaceAll,
    replaceOne,
    type EditorSelection,
    type FormatType
  } from './lib/editor';
  import { renderDocumentAsync, renderMarkdown, splitHtmlSections, type DocumentSection } from './lib/markdown';
  import { createFileAdapter } from './lib/fileAdapter';
  import type { DocumentInfo, DocumentMetadata, EditorMode, RecoverySnapshot, Settings, Theme, WorkspaceEntry } from './lib/types';

  /**
   * Shape shared by the two heading sources: the native renderer (level/text/
   * slug/line) and `extractHeadings` (adds a de-duplicated id and a byte offset).
   */
  type HeadingSource = {
    level: number;
    text: string;
    line: number;
    slug: string;
    id?: string;
    offset?: number;
  };

  const adapter = createFileAdapter();
  const defaultSettings: Settings = {
    theme: 'system',
    editorMode: 'source',
    fontSize: 16,
    lineHeight: 1.6,
    spellCheck: false,
    autoSave: true,
    autoSaveDelay: 800,
    showLineNumbers: false,
    wordWrap: true
  };

  let editor = createEditorState();
  let settings = loadSettings();
  let mode: EditorMode = settings.editorMode === 'read' ? 'read' : 'source';
  let hasDocument = false;
  let selection: EditorSelection = { start: 0, end: 0 };
  let cursor = { line: 1, column: 1 };
  let sections: DocumentSection[] = [];
  let headings = extractHeadings('');
  let stats = documentStats('');
  let recents: string[] = loadRecents();
  let workspace: WorkspaceEntry[] = [];
  let flatWorkspace: WorkspaceEntry[] = [];
  let workspaceName = '工作区';
  let sidebarVisible = true;
  let outlineVisible = true;
  let settingsOpen = false;
  let aboutOpen = false;
  let findOpen = false;
  let query = '';
  let replacement = '';
  let currentMatch = 0;
  let matches = findMatches('', '');
  let recoveries: RecoverySnapshot[] = [];
  let pendingRecovery: RecoverySnapshot | null = null;
  let externalConflict = false;
  let saveError: string | null = null;
  let toast: string | null = null;
  let busy: { label: string; progress: number | null } | null = null;
  let busyVisible = false;
  let busyTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingFirstRender: (() => void) | null = null;
  let editorPane: EditorPane;
  let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  let analysisTimer: ReturnType<typeof setTimeout> | null = null;
  let metadataTimer: ReturnType<typeof setInterval> | null = null;
  let systemThemeQuery: MediaQueryList | null = null;
  let saveInFlight = false;
  let metadataCheckToken = 0;
  let lastExternalMetadata: DocumentMetadata | null = null;
  let ignoredExternalFingerprint: string | null = null;
  let ignoreMissingExternal = false;
  let largeDocWarned = false;
  let unlistenNativeClose: (() => void) | null = null;
  let unlistenMenu: (() => void) | null = null;
  let renderToken = 0;
  /** Undo/redo is owned by CodeMirror in source mode; the toolbar mirrors it. */
  let canUndoState = false;
  let canRedoState = false;
  /**
   * Revision whose render is already in flight or done.
   *
   * Rendering is the expensive half of the data path (full document over IPC,
   * full HTML back, every section rebuilt), so it must not run while the user is
   * typing in source mode — that turned every keystroke pause into a multi-second
   * stall and made the next mode switch feel slow as well.
   *
   * Held in a plain object on purpose: updating a reactive variable from inside
   * the scheduling block that reads it would re-trigger the block.
   */
  const renderState = { revision: -1 };
  /**
   * Documents up to this size keep their textarea laid out at all times.
   *
   * Larger ones start without that layout (opening stays fast), but the layout is
   * never dropped again once it has been paid for: re-laying out a 10M-character
   * textarea costs ~1.6 s, and paying it on every switch is what made mode
   * switching feel like it took seconds. Pay it once, behind the overlay, then
   * every later switch is just an opacity flip.
   */
  const SOURCE_WARM_LIMIT = 1_000_000;
  let sourceWarmed = false;
  let matchCache: { content: string; query: string; result: ReturnType<typeof findMatches> } = {
    content: '',
    query: '',
    result: []
  };
  // The first render must happen regardless of mode so the outline is populated,
  // but after that only the reader consumes rendered HTML. Re-rendering the whole
  // document on every typing pause in source mode was the multi-second stall.
  /**
   * Decide whether the preview needs a render.
   *
   * Driven from `afterUpdate` rather than a `$:` block: a reactive statement that
   * both reads and (indirectly) writes the same scheduler state trips
   * `svelte/infinite-reactive-loop`, and the intent here is "reconcile after a
   * change", which is exactly what afterUpdate expresses.
   */
  function maybeRender() {
    if (editor.revision === renderState.revision) return;
    // The first render always runs so the outline is populated; after that only
    // the reader consumes rendered HTML.
    if (mode !== 'read' && renderState.revision >= 0) return;
    scheduleAnalysis(editor.content, editor.revision);
  }

  afterUpdate(maybeRender);

  // Word count is cheap next to a full render and stays useful in source mode.
  $: scheduleStats(editor.content);

  let statsTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Status bar counts, plus an outline refresh while the reader is not rendering.
   *
   * Source mode deliberately skips the full render (that is what made typing in a
   * large document stall), but the outline still has to match the text — clicks
   * navigate by heading line and index, so a stale list jumps to stale positions.
   * Extracting headings is a line scan (14 ms per MB) and `applyHeadings` skips
   * the update entirely when the structure did not change, so this stays cheap.
   */
  function scheduleStats(content: string) {
    if (statsTimer) clearTimeout(statsTimer);
    statsTimer = setTimeout(() => {
      stats = documentStats(content, { approximate: true });
      if (mode !== 'read') applyHeadings(extractHeadings(content));
    }, 1_000);
  }

  function analysisDelay(size: number): number {
    if (size > 200_000) return 320;
    if (size > 50_000) return 180;
    return 90;
  }

  function scheduleAnalysis(content: string, revision: number) {
    if (analysisTimer) clearTimeout(analysisTimer);
    analysisTimer = setTimeout(() => { void runAnalysis(content, revision); }, analysisDelay(content.length));
  }

  async function runAnalysis(content: string, revision: number) {
    const token = ++renderToken;
    // Mark optimistically so the reactive block does not schedule a duplicate.
    renderState.revision = revision;

    // Desktop: one Rust parse produces both the virtualized sections and the
    // complete heading list. Nothing is capped by document size.
    const rendered = await renderDocumentAsync(content);
    if (token !== renderToken) return;

    if (rendered) {
      sections = rendered.sections;
      applyHeadings(rendered.headings);
      settleFirstRender();
      return;
    }

    // Browser fallback shares the same section split so the reader behaves
    // identically; only the renderer differs.
    const html = renderMarkdown(content);
    if (token !== renderToken) return;
    sections = splitHtmlSections(html);
    headings = extractHeadings(content);
    settleFirstRender();
  }

  /**
   * Replace the outline only when it actually changed.
   *
   * Every heading gets rendered (tens of thousands on a large document), so a
   * fresh array on each keystroke would make Svelte re-run the whole list even
   * when the document's structure never moved.
   */
  function applyHeadings(next: HeadingSource[]) {
    if (headings.length === next.length) {
      let identical = true;
      for (let index = 0; index < next.length; index += 1) {
        const current = headings[index];
        const entry = next[index];
        if (current.line !== entry.line || current.level !== entry.level || current.text !== entry.text) {
          identical = false;
          break;
        }
      }
      if (identical) return;
    }
    headings = next.map((entry) => {
      const slug = entry.slug;
      return {
        // `extractHeadings` already de-duplicates ids; the native renderer only
        // returns the base slug, which the outline keys positionally.
        id: 'id' in entry && entry.id ? entry.id : slug,
        slug,
        text: entry.text,
        level: entry.level,
        line: entry.line,
        offset: 'offset' in entry && typeof entry.offset === 'number' ? entry.offset : 0
      };
    });
  }

  $: matches = cachedMatches(editor.content, query);

  function cachedMatches(content: string, needle: string) {
    if (matchCache.content === content && matchCache.query === needle) return matchCache.result;
    const result = findMatches(content, needle);
    matchCache = { content, query: needle, result };
    return result;
  }
  $: if (currentMatch >= matches.length) currentMatch = 0;
  $: documentName = editor.document?.name ?? '未命名文档';
  $: documentPath = editor.document?.path ?? null;
  $: sourceReady = sourceWarmed || editor.content.length <= SOURCE_WARM_LIMIT;
  $: layoutSidebar = sidebarVisible && mode !== 'read';
  $: layoutOutline = outlineVisible;

  function loadSettings(): Settings {
    try {
      const stored = JSON.parse(localStorage.getItem('rypora:settings') ?? '{}') as Partial<Settings> & { editorMode?: string };
      const merged = { ...defaultSettings, ...stored };
      // Drops the removed `live` mode persisted by earlier builds.
      return { ...merged, editorMode: merged.editorMode === 'read' ? 'read' : 'source' };
    } catch {
      return defaultSettings;
    }
  }

  function loadRecents(): string[] {
    try {
      const value = JSON.parse(localStorage.getItem('rypora:recents') ?? '[]');
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    } catch {
      return [];
    }
  }

  function resolvedTheme(theme: Theme): 'light' | 'dark' {
    if (theme !== 'system') return theme;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme() {
    document.documentElement.dataset.theme = resolvedTheme(settings.theme);
    document.documentElement.style.colorScheme = settings.theme === 'system' ? 'light dark' : settings.theme;
  }

  function persistSettings() {
    localStorage.setItem('rypora:settings', JSON.stringify(settings));
    applyTheme();
  }

  function showToast(message: string, error = false) {
    toast = message;
    saveError = error ? message : null;
    window.setTimeout(() => { toast = null; }, error ? 8000 : 3000);
  }

  function isDirty(): boolean {
    return isEditorDirty(editor);
  }

  function confirmDiscard(): boolean {
    return !isDirty() || window.confirm('当前文档有未保存的更改，确定放弃吗？');
  }

  function resetExternalTracking() {
    metadataCheckToken += 1;
    lastExternalMetadata = null;
    ignoredExternalFingerprint = null;
    ignoreMissingExternal = false;
    externalConflict = false;
  }

  function newDocument() {
    if (!confirmDiscard()) return;
    const now = Date.now();
    const document: DocumentInfo = {
      id: crypto.randomUUID(),
      name: 'Untitled.md',
      path: null,
      content: '',
      lastModified: now,
      size: 0
    };
    editor = { ...createEditorState('', document), saveStatus: 'unsaved' };
    selection = { start: 0, end: 0 };
    hasDocument = true;
    pendingRecovery = null;
    resetExternalTracking();
    mode = 'source';
    window.setTimeout(() => editorPane?.focusSelection(0), 0);
  }

  function loadDocument(document: DocumentInfo) {
    editor = createEditorState(document.content, document);
    toast = null;
    hasDocument = true;
    selection = { start: 0, end: 0 };
    cursor = { line: 1, column: 1 };
    externalConflict = false;
    saveError = null;
    largeDocWarned = false;
    sourceWarmed = false;
    renderState.revision = -1;
    resetExternalTracking();
    if (document.path) {
      recents = [document.path, ...recents.filter((path) => path !== document.path)].slice(0, 10);
      localStorage.setItem('rypora:recents', JSON.stringify(recents));
    }
  }

  async function openFile() {
    if (!confirmDiscard()) return;
    try {
      const document = await adapter.openFile();
      if (document) await presentDocument(document);
      else endBusy();
    } catch (error) {
      endBusy();
      showToast(`打开失败：${errorMessage(error)}`, true);
    }
  }

  async function openPath(path: string) {
    if (!confirmDiscard()) return;
    try {
      const document = await adapter.openPath(path);
      if (document) await presentDocument(document);
      else {
        endBusy();
        showToast('当前浏览器无法重新打开该路径，请使用文件选择器或桌面版。', true);
      }
    } catch (error) {
      endBusy();
      showToast(`打开失败：${errorMessage(error)}`, true);
    }
  }

  /**
   * Swap in a document and keep the overlay up until its first render lands.
   *
   * `loadDocument` only schedules analysis; the reader and the outline are built
   * on a later tick, so the promise resolves from `runAnalysis` instead of here.
   */
  async function presentDocument(document: DocumentInfo) {
    const ready = new Promise<void>((resolve) => { pendingFirstRender = resolve; });
    updateBusy('正在渲染文档…', null);
    loadDocument(document);
    await Promise.race([ready, new Promise<void>((resolve) => setTimeout(resolve, 8_000))]);
    await afterPaint();
    pendingFirstRender = null;
    endBusy();
  }

  /** Only reveal the overlay when the work outlives a short grace period. */
  function beginBusy(label: string, progress: number | null = null) {
    if (busyTimer) clearTimeout(busyTimer);
    busy = { label, progress };
    busyVisible = false;
    busyTimer = setTimeout(() => {
      busyTimer = null;
      if (busy) busyVisible = true;
    }, 150);
  }

  function updateBusy(label: string, progress: number | null) {
    if (!busy) {
      beginBusy(label, progress);
      return;
    }
    busy = { label, progress };
  }

  function endBusy() {
    if (busyTimer) {
      clearTimeout(busyTimer);
      busyTimer = null;
    }
    busy = null;
    busyVisible = false;
  }

  function settleFirstRender() {
    pendingFirstRender?.();
    pendingFirstRender = null;
  }

  /** Two frames: one for Svelte's flush, one for the resulting layout. */
  function afterPaint(): Promise<void> {
    return new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  }

  async function openWorkspace() {
    try {
      const entries = await adapter.openWorkspace();
      if (!entries) return;
      workspace = entries;
      flatWorkspace = flattenWorkspace(entries);
      workspaceName = flatWorkspace[0]?.path.split('/').slice(-2, -1)[0] || '工作区';
      sidebarVisible = true;
    } catch (error) {
      showToast(`打开文件夹失败：${errorMessage(error)}`, true);
    }
  }

  function flattenWorkspace(entries: WorkspaceEntry[]): WorkspaceEntry[] {
    return entries.flatMap((entry) => [entry, ...(entry.children ? flattenWorkspace(entry.children) : [])]);
  }

  async function refreshWorkspace() {
    if (!workspace.length) return;
    await openWorkspace();
  }

  async function saveDocument(saveAs = false) {
    if (!hasDocument || !editor.document || saveInFlight) return;
    if (!editor.document.path && !saveAs) {
      await saveDocument(true);
      return;
    }
    // CodeMirror mirrors its document on a trailing edge; flush before saving so
    // the file never lags the last keystrokes.
    const latest = editorPane?.getContent();
    if (latest !== undefined && latest !== editor.content) {
      editor = applyExternalContent(editor, latest);
    }
    const sessionId = editor.document?.id;
    if (!sessionId || !editor.document) return;
    const snapshotDocument = editor.document;
    const snapshotContent = editor.content;
    const savedRevision = editor.revision;
    const previousRecoveryId = snapshotDocument.path ?? snapshotDocument.id;
    saveInFlight = true;
    if (recoveryTimer) clearTimeout(recoveryTimer);
    recoveryTimer = null;
    editor = { ...editor, saveStatus: 'saving' };
    try {
      const document = saveAs
        ? await adapter.saveAs(snapshotDocument, snapshotContent)
        : await adapter.saveFile(snapshotDocument, snapshotContent);
      if (!document) {
        if (editor.document?.id === sessionId) editor = { ...editor, saveStatus: 'unsaved' };
        return;
      }
      const sameSession = editor.document?.id === sessionId || editor.document?.id === document.id;
      if (sameSession) {
        editor = { ...completeSave(editor, savedRevision), document };
        if (isDirty()) scheduleRecovery();
      }
      saveError = null;
      if (document.path) {
        recents = [document.path, ...recents.filter((path) => path !== document.path)].slice(0, 10);
        localStorage.setItem('rypora:recents', JSON.stringify(recents));
      }
      const recoveryIds = new Set([previousRecoveryId, document.path ?? document.id]);
      for (const id of recoveryIds) await adapter.discardRecovery(id);
      if (sameSession) showToast(saveAs ? `已另存为 ${document.name}` : '文档已保存');
    } catch (error) {
      if (editor.document?.id === sessionId) editor = { ...editor, saveStatus: 'error' };
      showToast(`保存失败：${errorMessage(error)}`, true);
    } finally {
      saveInFlight = false;
    }
  }

  function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  function scheduleRecovery() {
    if (!settings.autoSave || !hasDocument || !editor.document) return;
    if (!adapter.isNative && editor.content.length > 1_000_000) {
      if (!largeDocWarned) {
        largeDocWarned = true;
        showToast('文档过大，浏览器模式跳过本地恢复快照，请及时手动保存。', true);
      }
      return;
    }
    if (recoveryTimer) clearTimeout(recoveryTimer);
    // 大文档每写一次快照就是一次全量序列化 + IPC；拉长间隔避免与输入争抢主线程。
    const delay = Math.max(settings.autoSaveDelay ?? 800, editor.content.length > 200_000 ? 2_000 : 0);
    recoveryTimer = setTimeout(async () => {
      const snapshot: RecoverySnapshot = {
        id: editor.document!.path ?? editor.document!.id,
        documentPath: editor.document!.path,
        documentName: editor.document!.name,
        content: editor.content,
        savedAt: Date.now()
      };
      try {
        await adapter.saveRecovery(snapshot);
      } catch {
        showToast('恢复快照写入失败，请及时手动保存。', true);
      }
    }, delay);
  }

  function updateContent(value: string, start: number, end: number) {
    // CodeMirror already recorded the edit in its own history; re-recording here
    // would double the memory and make the toolbar's undo diverge from Ctrl+Z.
    editor = applyExternalContent(editor, value);
    selection = { start, end };
    scheduleRecovery();
  }

  function onHistory(event: CustomEvent<{ canUndo: boolean; canRedo: boolean }>) {
    canUndoState = event.detail.canUndo;
    canRedoState = event.detail.canRedo;
  }

  function updateSelection(start: number, end: number) {
    selection = { start, end };
  }

  function updateCursor(line: number, column: number) {
    cursor = { line, column };
  }

  function runUndo() {
    editorPane?.undo();
  }

  function runRedo() {
    editorPane?.redo();
  }

  /** Pull the latest text out of CodeMirror before an operation that rewrites it. */
  function flushEditorContent() {
    const latest = editorPane?.getContent();
    if (latest !== undefined && latest !== editor.content) {
      editor = applyExternalContent(editor, latest);
    }
  }

  function format(type: FormatType) {
    if (mode === 'read') mode = 'source';
    flushEditorContent();
    const next = applyFormat(editor, type, selection);
    if (next.content === editor.content && next.selection.start === selection.start && next.selection.end === selection.end) return;
    editorPane?.setContent(next.content, next.selection);
    editor = applyExternalContent(editor, next.content);
    selection = next.selection;
    scheduleRecovery();
  }

  function setMode(next: EditorMode) {
    if (next !== 'source') {
      applyMode(next);
      return;
    }
    if (sourceReady) {
      applyMode(next);
      return;
    }
    // First switch to source for a large document: the textarea has to lay out
    // the whole buffer synchronously (~1.6 s for 10M characters) and that work
    // cannot be split. Paint the overlay first so the UI explains the wait, then
    // keep the layout alive for every subsequent switch.
    beginBusy('正在展开源码视图…');
    window.setTimeout(() => {
      sourceWarmed = true;
      applyMode(next);
      requestAnimationFrame(() => requestAnimationFrame(() => endBusy()));
    }, 64);
  }

  function applyMode(next: EditorMode) {
    const wasReading = mode === 'read';
    mode = next;
    settings = { ...settings, editorMode: next };
    persistSettings();
    // Switching into the reader is an explicit request to see the document now;
    // don't wait out the typing debounce.
    if (next === 'read' && !wasReading && editor.revision !== renderState.revision) {
      if (analysisTimer) {
        clearTimeout(analysisTimer);
        analysisTimer = null;
      }
      void runAnalysis(editor.content, editor.revision);
    }
  }

  function openFind() {
    findOpen = !findOpen;
    if (findOpen) currentMatch = 0;
  }

  function selectMatch(index: number) {
    const match = matches[index];
    if (!match) return;
    currentMatch = index;
    if (mode === 'read') mode = 'source';
    window.setTimeout(() => editorPane?.focusSelection(match.start, match.end), 0);
  }

  function nextMatch(direction = 1) {
    if (!matches.length) return;
    selectMatch((currentMatch + direction + matches.length) % matches.length);
  }

  function replaceCurrent() {
    flushEditorContent();
    const match = matches[currentMatch];
    if (!match) return;
    const result = replaceOne(editor.content, query, replacement, { occurrence: currentMatch });
    if (!result.count) return;
    selection = { start: match.start, end: match.start + replacement.length };
    editorPane?.setContent(result.content, selection);
    editor = applyExternalContent(editor, result.content);
    scheduleRecovery();
  }

  function replaceEverything() {
    flushEditorContent();
    const result = replaceAll(editor.content, query, replacement);
    if (result.count) {
      editorPane?.setContent(result.content);
      editor = applyExternalContent(editor, result.content);
      scheduleRecovery();
      showToast(`已替换 ${result.count} 处`);
    }
  }

  /**
   * Navigate to an outline entry.
   *
   * The index is used directly instead of searching the heading list by line
   * number: duplicate line values and headings whose `line` does not survive a
   * round-trip made `findIndex` return -1, and the old fallback then jumped to
   * the first heading. No `setTimeout` either — the reader converges on the
   * target across frames by itself, so an extra turn only added a visible hop.
   */
  function jumpToHeading(line: number, index: number, text: string) {
    if (mode === 'source') {
      editorPane?.scrollToLine(line);
      return;
    }
    if (index < 0) return;
    editorPane?.scrollToHeading(index, text);
  }

  function changeSettings(next: Settings) {
    settings = next;
    mode = next.editorMode;
    persistSettings();
  }

  async function restoreRecovery() {
    if (!pendingRecovery) return;
    const snapshot = pendingRecovery;
    const document: DocumentInfo = {
      id: snapshot.documentPath ?? crypto.randomUUID(),
      name: snapshot.documentName,
      path: snapshot.documentPath,
      content: snapshot.content,
      lastModified: snapshot.savedAt,
      size: new Blob([snapshot.content]).size
    };
    editor = { ...createEditorState(snapshot.content, document), saveStatus: 'unsaved' };
    hasDocument = true;
    pendingRecovery = null;
    resetExternalTracking();
    scheduleRecovery();
  }

  async function discardRecovery() {
    if (!pendingRecovery) return;
    await adapter.discardRecovery(pendingRecovery.id);
    recoveries = recoveries.filter((item) => item.id !== pendingRecovery!.id);
    pendingRecovery = recoveries[0] ?? null;
  }

  async function checkExternalChange() {
    const path = editor.document?.path;
    if (!adapter.isNative || !path || saveInFlight || globalThis.document.hidden) return;
    const token = ++metadataCheckToken;
    const document = editor.document;
    if (!document) return;
    try {
      const metadata = await adapter.metadata(path);
      if (token !== metadataCheckToken || editor.document?.id !== document.id) return;
      lastExternalMetadata = metadata;
      if (!metadata) {
        if (!ignoreMissingExternal) externalConflict = true;
        return;
      }
      ignoreMissingExternal = false;
      const fingerprint = `${metadata.size}:${metadata.lastModified ?? ''}`;
      if (fingerprint === ignoredExternalFingerprint) return;
      if (metadata.size !== document.size || metadata.lastModified !== document.lastModified) externalConflict = true;
    } catch {
      if (token === metadataCheckToken && editor.document?.id === document.id) externalConflict = true;
    }
  }

  async function reloadExternal() {
    if (!editor.document?.path) return;
    if (isDirty() && !window.confirm('重新载入会丢弃当前未保存更改，继续吗？')) return;
    const document = await adapter.openPath(editor.document.path);
    if (document) {
      loadDocument(document);
      showToast('已重新载入外部更改');
    }
  }

  function keepExternal() {
    externalConflict = false;
    metadataCheckToken += 1;
    if (lastExternalMetadata) {
      ignoredExternalFingerprint = `${lastExternalMetadata.size}:${lastExternalMetadata.lastModified ?? ''}`;
      ignoreMissingExternal = false;
    } else {
      ignoreMissingExternal = true;
    }
  }

  async function insertDroppedFile(file: File) {
    if (!file.name.toLowerCase().endsWith('.md')) {
      showToast('拖入的文件不是 Markdown 文档。', true);
      return;
    }
    try {
      const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      const document: DocumentInfo = {
        id: crypto.randomUUID(),
        name: file.name,
        path: null,
        content,
        lastModified: file.lastModified,
        size: file.size
      };
      await presentDocument(document);
    } catch {
      showToast('打开失败：文件不是有效的 UTF-8 文档。', true);
    }
  }

  async function handleNativeClose() {
    if (isDirty() && !window.confirm('当前文档有未保存的更改，确定放弃吗？')) return;
    const { invoke } = await import('@tauri-apps/api/core');
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await invoke('allow_close');
    await getCurrentWindow().close();
  }

  function insertTextAtSelection(text: string) {
    editorPane?.insertText(text);
    scheduleRecovery();
  }

  function handleMenuId(id: string) {
    switch (id) {
      case 'new': newDocument(); break;
      case 'open': void openFile(); break;
      case 'save': void saveDocument(); break;
      case 'save-as': void saveDocument(true); break;
      case 'undo': runUndo(); break;
      case 'redo': runRedo(); break;
      case 'cut': document.execCommand('cut'); break;
      case 'copy': document.execCommand('copy'); break;
      case 'paste':
        navigator.clipboard.readText().then(insertTextAtSelection).catch(() => showToast('粘贴失败：剪贴板访问被拒绝。', true));
        break;
      case 'select-all': editorPane?.focusSelection(0, editorPane?.getContent().length ?? 0); break;
      case 'find': openFind(); break;
      case 'mode-source': setMode('source'); break;
      case 'mode-read': setMode('read'); break;
      case 'toggle-sidebar': sidebarVisible = !sidebarVisible; break;
      case 'toggle-outline': outlineVisible = !outlineVisible; break;
      case 'about': aboutOpen = true; break;
      case 'quit': void handleNativeClose(); break;
    }
  }

  function onOpenProgress(event: Event) {
    const detail = (event as CustomEvent<{ loaded: number; total: number }>).detail;
    if (!detail?.total) return;
    updateBusy('正在读取文档…', Math.min(100, Math.round((detail.loaded / detail.total) * 100)));
  }

  function onKeydown(event: KeyboardEvent) {
    if (!(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'n') { event.preventDefault(); newDocument(); }
    else if (key === 'o') { event.preventDefault(); void openFile(); }
    else if (key === 's') { event.preventDefault(); void saveDocument(event.shiftKey); }
    else if (key === 'f') { event.preventDefault(); openFind(); }
    else if (key === 'b') { event.preventDefault(); format('bold'); }
    else if (key === 'i') { event.preventDefault(); format('italic'); }
    else if (key === 'k') { event.preventDefault(); format('link'); }
    else if (key === '/') { event.preventDefault(); setMode(mode === 'source' ? 'read' : 'source'); }
    else if (key === 'z') {
      event.preventDefault();
      if (event.shiftKey) runRedo();
      else runUndo();
    }
  }

  onMount(() => {
    applyTheme();
    systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
    systemThemeQuery.addEventListener('change', () => { if (settings.theme === 'system') applyTheme(); });
    window.addEventListener('keydown', onKeydown);
    window.addEventListener('rypora:open-progress', onOpenProgress);
    window.addEventListener('beforeunload', (event) => {
      if (isDirty()) { event.preventDefault(); event.returnValue = ''; }
    });
    if (adapter.isNative) {
      void (async () => {
        const { listen } = await import('@tauri-apps/api/event');
        unlistenNativeClose = await listen('rypora:close-requested', () => { void handleNativeClose(); });
        unlistenMenu = await listen<{ id?: string } | string>('tauri://menu-event', (event) => {
          const payload = event.payload;
          const id = typeof payload === 'string' ? payload : payload?.id;
          if (id) handleMenuId(id);
        });
      })();
    }
    void adapter.listRecovery().then((items) => {
      recoveries = items;
      pendingRecovery = items[0] ?? null;
    }).catch(() => showToast('无法读取恢复快照。', true));
    metadataTimer = setInterval(() => { void checkExternalChange(); }, 2000);
    return () => {
      window.removeEventListener('keydown', onKeydown);
      window.removeEventListener('rypora:open-progress', onOpenProgress);
      unlistenNativeClose?.();
      unlistenMenu?.();
      systemThemeQuery?.removeEventListener('change', applyTheme);
      if (metadataTimer) clearInterval(metadataTimer);
      if (recoveryTimer) clearTimeout(recoveryTimer);
      if (analysisTimer) clearTimeout(analysisTimer);
      if (statsTimer) clearTimeout(statsTimer);
    };
  });
</script>

<div class="app-shell">
  <Toolbar
    {mode}
    dirty={isDirty()}
    canUndo={canUndoState}
    canRedo={canRedoState}
    {sidebarVisible}
    {outlineVisible}
    on:new={newDocument}
    on:open={() => void openFile()}
    on:save={() => void saveDocument()}
    on:saveAs={() => void saveDocument(true)}
    on:undo={runUndo}
    on:redo={runRedo}
    on:mode={(event) => setMode(event.detail.mode)}
    on:format={(event) => format(event.detail.format)}
    on:find={openFind}
    on:settings={() => { settingsOpen = true; }}
    on:about={() => { aboutOpen = true; }}
    on:sidebar={() => { sidebarVisible = !sidebarVisible; }}
    on:outline={() => { outlineVisible = !outlineVisible; }}
  />

  {#if hasDocument}
    <div class="main-layout" class:no-sidebar={!layoutSidebar} class:no-outline={!layoutOutline}>
      {#if pendingRecovery}
        <RecoveryBanner documentName={pendingRecovery.documentName} savedAt={pendingRecovery.savedAt} on:restore={() => void restoreRecovery()} on:discard={() => void discardRecovery()} />
      {/if}
      <Sidebar entries={flatWorkspace} currentPath={documentPath} {workspaceName} hidden={!layoutSidebar} on:open={(event) => void openPath(event.detail.path)} on:folder={() => void openWorkspace()} on:refresh={() => void refreshWorkspace()} />
      <main class="center-pane">
        {#if findOpen}
          <FindBar {query} {replacement} matchCount={matches.length} {currentMatch}
            on:query={(event) => { query = event.detail.value; currentMatch = 0; }}
            on:replacement={(event) => { replacement = event.detail.value; }}
            on:next={() => nextMatch(1)} on:previous={() => nextMatch(-1)}
            on:replace={replaceCurrent} on:replaceAll={replaceEverything} on:close={() => { findOpen = false; }} />
        {/if}
        {#if externalConflict}
          <div class="external-banner" role="alert">
            <span>文件已被外部程序更改或删除</span>
            <button onclick={() => void reloadExternal()}>重新载入</button>
            <button onclick={keepExternal}>保留当前内容</button>
          </div>
        {/if}
        <EditorPane bind:this={editorPane} content={editor.content} {sections} {mode} {sourceReady} fontSize={settings.fontSize} lineHeight={settings.lineHeight} spellCheck={settings.spellCheck} wordWrap={settings.wordWrap}
          on:input={(event) => updateContent(event.detail.value, event.detail.start, event.detail.end)}
          on:select={(event) => updateSelection(event.detail.start, event.detail.end)}
          on:cursor={(event) => updateCursor(event.detail.line, event.detail.column)}
          on:drop={(event) => void insertDroppedFile(event.detail.file)}
          on:history={onHistory} />
      </main>
      {#if layoutOutline}
        <Outline {headings} {documentName} {documentPath} words={stats.words} characters={stats.characters} paragraphs={stats.paragraphs} on:jump={(event) => jumpToHeading(event.detail.line, event.detail.index, event.detail.text)} />
      {/if}
    </div>
  {:else}
    <div class="main-layout">
      {#if pendingRecovery}
        <RecoveryBanner documentName={pendingRecovery.documentName} savedAt={pendingRecovery.savedAt} on:restore={() => void restoreRecovery()} on:discard={() => void discardRecovery()} />
      {/if}
      <Welcome {recents} on:new={newDocument} on:open={() => void openFile()} on:folder={() => void openWorkspace()} on:recent={(event) => void openPath(event.detail.path)} />
    </div>
  {/if}

  <StatusBar status={editor.saveStatus} words={stats.words} characters={stats.characters} line={cursor.line} column={cursor.column} {mode} error={saveError} />
</div>

{#if settingsOpen}<SettingsDialog {settings} on:change={(event) => changeSettings(event.detail.settings)} on:close={() => { settingsOpen = false; }} />{/if}
{#if aboutOpen}<AboutDialog on:close={() => { aboutOpen = false; }} />{/if}
{#if busyVisible && busy}<LoadingOverlay label={busy.label} progress={busy.progress} />{/if}
{#if toast}<div class="toast" class:error={Boolean(saveError)} role="status">{toast}</div>{/if}
