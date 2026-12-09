import type {
  DocumentInfo,
  DocumentMetadata,
  FileAdapter,
  RecoverySnapshot,
  Settings,
  WorkspaceEntry,
} from './types';

export type { DocumentInfo, DocumentMetadata, FileAdapter, RecoverySnapshot, Settings, WorkspaceEntry } from './types';

export const defaultSettings: Settings = {
  theme: 'system',
  editorMode: 'source',
  fontSize: 16,
  lineHeight: 1.65,
  spellCheck: true,
  autoSave: true,
  autoSaveDelay: 1_000,
  showLineNumbers: false,
  wordWrap: true,
};

const STORAGE_KEYS = {
  recents: 'rypora.recents',
  settings: 'rypora.settings',
  recovery: 'rypora.recovery',
} as const;

function storage(): Storage | undefined {
  try {
    return globalThis.window?.localStorage ?? globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const value = storage()?.getItem(key);
    return value === null || value === undefined ? fallback : JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown): void {
  storage()?.setItem(key, JSON.stringify(value));
}

function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

function byteSize(content: string): number {
  return new Blob([content]).size;
}

abstract class StoredPreferences {
  loadSettings(): Settings {
    const stored = readStorage<Partial<Settings> | null>(STORAGE_KEYS.settings, null);
    if (!stored || typeof stored !== 'object') return { ...defaultSettings };
    return {
      ...defaultSettings,
      ...stored,
      autoSave: stored.autoSave ?? stored.autosave ?? defaultSettings.autoSave,
      autoSaveDelay: stored.autoSaveDelay ?? stored.autosaveDelay ?? defaultSettings.autoSaveDelay,
    };
  }

  saveSettings(settings: Settings): void {
    writeStorage(STORAGE_KEYS.settings, settings);
  }

  getRecents(): DocumentInfo[] {
    const stored = readStorage<DocumentInfo[]>(STORAGE_KEYS.recents, []);
    return Array.isArray(stored) ? stored : [];
  }

  addRecent(info: DocumentInfo): void {
    const recents = this.getRecents().filter((entry) => entry.path !== info.path && entry.id !== info.id);
    writeStorage(STORAGE_KEYS.recents, [{ ...info, content: '' }, ...recents].slice(0, 10));
  }

  clearRecents(): void {
    writeStorage(STORAGE_KEYS.recents, []);
  }
}

function pickBrowserFiles(directory = false): Promise<File[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = directory;
    if (directory) {
      input.setAttribute('webkitdirectory', '');
    } else {
      input.accept = '.md,.markdown,.txt,text/markdown,text/plain';
    }

    const finish = (files: File[]) => {
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
      input.remove();
      resolve(files);
    };
    const onChange = () => finish(Array.from(input.files ?? []));
    const onCancel = () => finish([]);
    input.addEventListener('change', onChange);
    input.addEventListener('cancel', onCancel);
    document.body.appendChild(input);
    try {
      input.click();
    } catch (error) {
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
      input.remove();
      reject(error);
    }
  });
}

async function readUtf8(file: File): Promise<string> {
  const buffer = typeof file.arrayBuffer === 'function'
    ? await file.arrayBuffer()
    : await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener('load', () => resolve(reader.result as ArrayBuffer));
        reader.addEventListener('error', () => reject(reader.error ?? new Error(`Unable to read ${file.name}`)));
        reader.readAsArrayBuffer(file);
      });
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer);
}

interface WritableFileStream {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

interface BrowserFileHandle {
  name: string;
  createWritable(): Promise<WritableFileStream>;
}

interface SavePickerOptions {
  suggestedName?: string;
  types?: Array<{
    description: string;
    accept: Record<string, string[]>;
  }>;
}

type SaveFilePicker = (options?: SavePickerOptions) => Promise<BrowserFileHandle>;

function browserSavePicker(): SaveFilePicker | undefined {
  return (globalThis as typeof globalThis & { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
}

function documentFromFile(file: File, content: string, path: string | null): DocumentInfo {
  return {
    id: `${path ?? file.name}:${file.lastModified}:${file.size}`,
    name: file.name,
    path,
    content,
    lastModified: file.lastModified,
    size: file.size,
  };
}

function savedDocument(info: DocumentInfo, content: string, path: string | null, lastModified = Date.now()): DocumentInfo {
  const resolvedPath = path ?? info.path;
  return {
    ...info,
    id: resolvedPath ?? info.id,
    name: basename(resolvedPath ?? info.name),
    path: resolvedPath,
    content,
    lastModified,
    size: byteSize(content),
  };
}

function untitledDocument(): DocumentInfo {
  return {
    id: `untitled:${Date.now()}`,
    name: '未命名.md',
    path: null,
    content: '',
    lastModified: null,
    size: 0,
  };
}

interface WorkspaceNode {
  name: string;
  path: string;
  type: 'file' | 'directory';
  children: Map<string, WorkspaceNode>;
}

function workspaceTree(files: File[]): WorkspaceEntry[] {
  const root: WorkspaceNode = { name: '', path: '', type: 'directory', children: new Map() };
  for (const file of files) {
    const parts = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).split(/[\\/]/).filter(Boolean);
    let parent = root;
    parts.forEach((part, index) => {
      const isFile = index === parts.length - 1;
      let node = parent.children.get(part);
      if (!node) {
        node = { name: part, path: parts.slice(0, index + 1).join('/'), type: isFile ? 'file' : 'directory', children: new Map() };
        parent.children.set(part, node);
      }
      parent = node;
    });
  }

  const serialize = (node: WorkspaceNode): WorkspaceEntry[] => Array.from(node.children.values())
    .sort((left, right) => left.type === right.type ? left.name.localeCompare(right.name) : left.type === 'directory' ? -1 : 1)
    .map((entry) => entry.type === 'directory'
      ? { name: entry.name, path: entry.path, type: 'directory', children: serialize(entry) }
      : { name: entry.name, path: entry.path, type: 'file' });
  return serialize(root);
}

export class BrowserFileAdapter extends StoredPreferences implements FileAdapter {
  readonly isNative = false;
  private readonly files = new Map<string, File>();
  private readonly handles = new Map<string, BrowserFileHandle>();

  async openFile(): Promise<DocumentInfo | null> {
    const files = await pickBrowserFiles();
    const file = files[0];
    if (!file) return null;
    const content = await readUtf8(file);
    const path = (file as File & { path?: string }).path || file.name;
    this.files.set(path, file);
    const info = documentFromFile(file, content, path);
    this.addRecent(info);
    return info;
  }

  private async writeHandle(handle: BrowserFileHandle, content: string): Promise<void> {
    const writable = await handle.createWritable();
    try {
      await writable.write(content);
    } finally {
      await writable.close();
    }
  }

  private download(info: DocumentInfo, content: string): DocumentInfo {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = info.name || 'untitled.md';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
      URL.revokeObjectURL(url);
    }
    return { ...savedDocument(info, content, null), id: info.id, path: null };
  }

  private async pickAndSave(info: DocumentInfo | null, content: string): Promise<DocumentInfo | null> {
    const current = info ?? untitledDocument();
    const picker = browserSavePicker();
    if (!picker) return this.download(current, content);

    try {
      const handle = await picker({
        suggestedName: current.name || 'untitled.md',
        types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.txt'] } }],
      });
      await this.writeHandle(handle, content);
      const path = handle.name;
      this.handles.set(path, handle);
      return savedDocument(current, content, path);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
      if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
        return this.download(current, content);
      }
      throw error;
    }
  }

  async saveFile(info: DocumentInfo | null, content: string): Promise<DocumentInfo> {
    if (info?.path) {
      const cached = this.handles.get(info.path);
      if (cached) {
        await this.writeHandle(cached, content);
        return savedDocument(info, content, info.path);
      }
    }
    const saved = await this.pickAndSave(info, content);
    if (!saved) throw new DOMException('Save was cancelled', 'AbortError');
    return saved;
  }

  async saveAs(info: DocumentInfo | null, content: string): Promise<DocumentInfo | null> {
    return this.pickAndSave(info, content);
  }

  /** A browser file input cannot reopen an arbitrary path without user interaction. */
  async openPath(path: string): Promise<DocumentInfo | null> {
    const file = this.files.get(path);
    if (!file) return null;
    const content = await readUtf8(file);
    const info = documentFromFile(file, content, path);
    this.addRecent(info);
    return info;
  }

  async openWorkspace(): Promise<WorkspaceEntry[] | null> {
    const files = await pickBrowserFiles(true);
    if (files.length === 0) return null;
    for (const file of files) {
      const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      this.files.set(path, file);
    }
    return workspaceTree(files);
  }

  async metadata(path: string): Promise<DocumentMetadata | null> {
    const file = this.files.get(path);
    return file ? { path, size: file.size, lastModified: file.lastModified } : null;
  }

  async listRecovery(): Promise<RecoverySnapshot[]> {
    const snapshots = readStorage<RecoverySnapshot[]>(STORAGE_KEYS.recovery, []);
    return Array.isArray(snapshots) ? snapshots.sort((left, right) => right.savedAt - left.savedAt) : [];
  }

  async saveRecovery(snapshot: RecoverySnapshot): Promise<void> {
    const snapshots = await this.listRecovery();
    const next = [snapshot, ...snapshots.filter((entry) => entry.id !== snapshot.id)].slice(0, 20);
    for (let keep = next.length; keep > 0; keep -= 1) {
      try {
        writeStorage(STORAGE_KEYS.recovery, next.slice(0, keep));
        return;
      } catch (error) {
        const quota = error instanceof DOMException && error.name === 'QuotaExceededError';
        if (!quota || keep === 1) {
          throw quota ? new Error('恢复快照过大，无法在本地保存，请及时保存文档。') : error;
        }
      }
    }
  }

  async discardRecovery(id: string): Promise<void> {
    const snapshots = await this.listRecovery();
    writeStorage(STORAGE_KEYS.recovery, snapshots.filter((entry) => entry.id !== id));
  }

  /** Browser File objects are snapshots; there is no continuous external-change monitor. */
  async checkExternalChanges(_info: DocumentInfo): Promise<boolean | null> {
    return null;
  }
}

export interface NativeMetadataDto {
  path: string;
  size: number;
  modified_at_ms: number | null;
  read_only: boolean;
}

export interface NativeDocumentDto {
  path: string;
  content: string;
  has_bom: boolean;
  newline_style: 'lf' | 'crlf' | 'cr' | 'mixed' | 'none';
  metadata: NativeMetadataDto;
}

export interface NativeSaveResultDto {
  path: string;
  bytes_written: number;
  metadata: NativeMetadataDto;
}

export interface NativeWorkspaceEntryDto {
  path: string;
  name: string;
  kind: 'file' | 'directory';
}

export interface NativeRecoveryDto {
  key: string;
  snapshot: NativeDocumentDto;
}

export interface NativeReadBeginDto {
  token: string;
  path: string;
  size: number;
  modifiedAtMs: number | null;
}

export interface NativeReadChunkDto {
  content: string;
  nextOffset: number;
  done: boolean;
}

function mapMetadata(dto: NativeMetadataDto): DocumentMetadata {
  return { path: dto.path, size: dto.size, lastModified: dto.modified_at_ms };
}

function mapDocument(dto: NativeDocumentDto): DocumentInfo {
  return {
    id: dto.path,
    name: basename(dto.path),
    path: dto.path,
    content: dto.content,
    lastModified: dto.metadata.modified_at_ms,
    size: dto.metadata.size,
  };
}

function recoveryDto(snapshot: RecoverySnapshot): NativeRecoveryDto {
  const path = snapshot.documentPath ?? `untitled:${snapshot.id}`;
  return {
    key: snapshot.id,
    snapshot: {
      path,
      content: snapshot.content,
      has_bom: snapshot.content.startsWith('\uFEFF'),
      newline_style: snapshot.content.includes('\r\n') ? 'crlf' : snapshot.content ? 'lf' : 'none',
      metadata: {
        path,
        size: byteSize(snapshot.content),
        modified_at_ms: snapshot.savedAt,
        read_only: false,
      },
    },
  };
}

function mapRecovery(dto: NativeRecoveryDto): RecoverySnapshot {
  const path = dto.snapshot.path.startsWith('untitled:') || dto.snapshot.path === '' ? null : dto.snapshot.path;
  return {
    id: dto.key,
    documentPath: path,
    documentName: path ? basename(path) : 'Untitled.md',
    content: dto.snapshot.content,
    savedAt: dto.snapshot.metadata.modified_at_ms ?? 0,
  };
}

export class NativeFileAdapter extends StoredPreferences implements FileAdapter {
  readonly isNative = true;

  async openFile(): Promise<DocumentInfo | null> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({
      multiple: false,
      filters: [{ name: 'Documents', extensions: ['md', 'markdown', 'txt'] }],
    });
    const path = Array.isArray(selected) ? selected[0] : selected;
    if (!path) return null;
    return this.openPath(path);
  }

  async openPath(path: string): Promise<DocumentInfo | null> {
    const { invoke } = await import('@tauri-apps/api/core');
    const metadata = await invoke<NativeMetadataDto>('document_metadata', { path });
    if (metadata.size > 1_000_000) {
      const session = await invoke<NativeReadBeginDto>('begin_document_read', { path });
      let content = '';
      let offset = 0;
      try {
        while (true) {
          const chunk = await invoke<NativeReadChunkDto>('read_document_chunk', { token: session.token, offset });
          content += chunk.content;
          offset = chunk.nextOffset;
          window.dispatchEvent(new CustomEvent('rypora:open-progress', { detail: { loaded: offset, total: session.size } }));
          if (chunk.done) break;
        }
      } finally {
        await invoke('end_document_read', { token: session.token });
      }
      const info: DocumentInfo = {
        id: path,
        name: basename(path),
        path,
        content,
        lastModified: session.modifiedAtMs,
        size: session.size,
      };
      this.addRecent(info);
      return info;
    }
    const info = mapDocument(await invoke<NativeDocumentDto>('read_document', { path }));
    this.addRecent(info);
    return info;
  }

  private async writeNative(path: string, content: string): Promise<NativeSaveResultDto> {
    const { invoke } = await import('@tauri-apps/api/core');
    if (content.length <= 1_000_000) return invoke<NativeSaveResultDto>('write_document', { path, content });
    const token = await invoke<string>('begin_document_write', { path });
    try {
      const chunkSize = 256 * 1024;
      for (let start = 0; start < content.length; start += chunkSize) {
        let end = Math.min(start + chunkSize, content.length);
        if (end < content.length && /[\uD800-\uDBFF]/.test(content[end - 1])) end -= 1;
        await invoke('write_document_chunk', { token, content: content.slice(start, end) });
      }
      return await invoke<NativeSaveResultDto>('commit_document_write', { token });
    } catch (error) {
      await invoke('abort_document_write', { token });
      throw error;
    }
  }

  async saveFile(info: DocumentInfo | null, content: string): Promise<DocumentInfo> {
    if (!info?.path) {
      const saved = await this.saveAs(info, content);
      if (!saved) throw new DOMException('Save was cancelled', 'AbortError');
      return saved;
    }
    const result = await this.writeNative(info.path, content);
    return {
      ...info,
      id: result.path,
      name: basename(result.path),
      path: result.path,
      content,
      size: result.metadata.size,
      lastModified: result.metadata.modified_at_ms,
    };
  }

  async saveAs(info: DocumentInfo | null, content: string): Promise<DocumentInfo | null> {
    const current = info ?? untitledDocument();
    const { save } = await import('@tauri-apps/plugin-dialog');
    const path = await save({ defaultPath: current.name, filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }] });
    if (!path) return null;
    const result = await this.writeNative(path, content);
    return {
      ...current,
      id: result.path,
      name: basename(result.path),
      path: result.path,
      content,
      size: result.metadata.size,
      lastModified: result.metadata.modified_at_ms,
    };
  }

  async openWorkspace(): Promise<WorkspaceEntry[] | null> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({ directory: true, multiple: false });
    const path = Array.isArray(selected) ? selected[0] : selected;
    if (!path) return null;
    const { invoke } = await import('@tauri-apps/api/core');
    const entries = await invoke<NativeWorkspaceEntryDto[]>('list_workspace', { path });
    return entries.map((entry) => ({ name: entry.name, path: entry.path, type: entry.kind }));
  }

  async metadata(path: string): Promise<DocumentMetadata | null> {
    const { invoke } = await import('@tauri-apps/api/core');
    const metadata = await invoke<NativeMetadataDto | null>('document_metadata', { path });
    return metadata ? mapMetadata(metadata) : null;
  }

  async listRecovery(): Promise<RecoverySnapshot[]> {
    const { invoke } = await import('@tauri-apps/api/core');
    const entries = await invoke<NativeRecoveryDto[]>('list_recovery', {});
    return entries.map(mapRecovery);
  }

  async saveRecovery(snapshot: RecoverySnapshot): Promise<void> {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<void>('save_recovery', { snapshot: recoveryDto(snapshot) });
  }

  async discardRecovery(id: string): Promise<void> {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<void>('delete_recovery', { id });
  }

  async checkExternalChanges(_info: DocumentInfo): Promise<boolean | null> {
    return null;
  }
}

export function createFileAdapter(): FileAdapter {
  const runtime = globalThis as typeof globalThis & { __TAURI_INTERNALS__?: unknown };
  return runtime.__TAURI_INTERNALS__ ? new NativeFileAdapter() : new BrowserFileAdapter();
}
