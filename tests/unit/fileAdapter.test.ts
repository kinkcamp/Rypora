import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserFileAdapter,
  NativeFileAdapter,
  createFileAdapter,
  defaultSettings,
  type DocumentInfo,
} from '../../src/lib/fileAdapter';

const nativeMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: nativeMocks.invoke }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: nativeMocks.open, save: nativeMocks.save }));

function info(path = '笔记.md'): DocumentInfo {
  return {
    id: path,
    name: path.split('/').at(-1) ?? path,
    path,
    content: 'old',
    lastModified: 1,
    size: 3,
  };
}

function selectFiles(files: File[], expectations?: (input: HTMLInputElement) => void): void {
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    expectations?.(this);
    Object.defineProperty(this, 'files', { configurable: true, value: files });
    this.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function blobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(String(reader.result)));
    reader.addEventListener('error', () => reject(reader.error));
    reader.readAsText(blob);
  });
}

beforeEach(() => {
  window.localStorage.clear();
  nativeMocks.invoke.mockReset();
  nativeMocks.open.mockReset();
  nativeMocks.save.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('browser file adapter', () => {
  it('opens selected files as UTF-8 and exposes snapshot metadata', async () => {
    const file = new File(['# 中文\n内容 😀'], '中文.md', { type: 'text/markdown', lastModified: 123 });
    selectFiles([file], (input) => {
      expect(input.type).toBe('file');
      expect(input.accept).toContain('.md');
    });

    const adapter = new BrowserFileAdapter();
    const opened = await adapter.openFile();
    expect(opened).toMatchObject({ name: '中文.md', content: '# 中文\n内容 😀', lastModified: 123, size: new Blob(['# 中文\n内容 😀']).size });
    expect(await adapter.metadata('中文.md')).toMatchObject({ lastModified: 123, size: opened!.size });
    expect(await adapter.metadata('unknown.md')).toBeNull();
    expect(adapter.isNative).toBe(false);
  });

  it('returns null when the file picker is cancelled', async () => {
    selectFiles([]);
    expect(await new BrowserFileAdapter().openFile()).toBeNull();
  });

  it('rejects invalid UTF-8 instead of inserting replacement characters', async () => {
    const file = new File([new Uint8Array([0xff, 0xfe, 0xfd])], 'invalid.md', { type: 'text/markdown' });
    selectFiles([file]);
    await expect(new BrowserFileAdapter().openFile()).rejects.toThrow();
  });

  it('can save a new document without an existing DocumentInfo', async () => {
    const write = vi.fn();
    const close = vi.fn();
    vi.stubGlobal('showSaveFilePicker', vi.fn().mockResolvedValue({ name: 'new.md', createWritable: vi.fn().mockResolvedValue({ write, close }) }));
    const saved = await new BrowserFileAdapter().saveFile(null, 'new document');
    expect(saved).toMatchObject({ name: 'new.md', path: 'new.md', content: 'new document' });
    expect(write).toHaveBeenCalledWith('new document');
  });

  it('prefers File System Access handles and caches them for later saves', async () => {
    const write = vi.fn();
    const close = vi.fn();
    const handle = { name: 'note.md', createWritable: vi.fn().mockResolvedValue({ write, close }) };
    const picker = vi.fn().mockResolvedValue(handle);
    vi.stubGlobal('showSaveFilePicker', picker);

    const adapter = new BrowserFileAdapter();
    const saved = await adapter.saveFile(info(), '你好');
    expect(picker).toHaveBeenCalledTimes(1);
    expect(handle.createWritable).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith('你好');
    expect(close).toHaveBeenCalledTimes(1);
    expect(saved).toMatchObject({ name: 'note.md', content: '你好', size: 6 });

    await adapter.saveFile(saved, 'again');
    expect(picker).toHaveBeenCalledTimes(1);
    expect(handle.createWritable).toHaveBeenCalledTimes(2);
  });

  it('falls back to a Blob download and treats save-as cancellation as null', async () => {
    vi.stubGlobal('showSaveFilePicker', undefined);
    const createObjectURL = vi.fn().mockReturnValue('blob:rypora-test');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    const adapter = new BrowserFileAdapter();
    const saved = await adapter.saveAs(info(), '下载内容');
    expect(saved).toMatchObject({ name: '笔记.md', content: '下载内容' });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob.type).toBe('text/markdown;charset=utf-8');
    expect(await blobText(blob)).toBe('下载内容');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:rypora-test');

    vi.stubGlobal('showSaveFilePicker', vi.fn().mockRejectedValue(new DOMException('cancelled', 'AbortError')));
    expect(await adapter.saveAs(info(), 'cancelled')).toBeNull();
  });

  it('falls back to a Blob download when the platform denies file handle writes', async () => {
    const handle = {
      name: 'note.md',
      createWritable: vi.fn().mockRejectedValue(new DOMException('not allowed', 'NotAllowedError')),
    };
    vi.stubGlobal('showSaveFilePicker', vi.fn().mockResolvedValue(handle));
    const createObjectURL = vi.fn().mockReturnValue('blob:rypora-fallback');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    const saved = await new BrowserFileAdapter().saveAs(info(), '回退内容');
    expect(saved).toMatchObject({ name: '笔记.md', content: '回退内容' });
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(await blobText(blob)).toBe('回退内容');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:rypora-fallback');
  });

  it('opens a directory tree through a webkitdirectory input', async () => {
    const files = [
      new File(['# Root'], 'root.md'),
      new File(['# Nested'], 'a.md'),
    ];
    Object.defineProperty(files[0], 'webkitRelativePath', { value: 'workspace/root.md' });
    Object.defineProperty(files[1], 'webkitRelativePath', { value: 'workspace/docs/a.md' });
    selectFiles(files, (input) => expect(input.hasAttribute('webkitdirectory')).toBe(true));

    const adapter = new BrowserFileAdapter();
    const entries = await adapter.openWorkspace();
    expect(entries).toHaveLength(1);
    expect(entries?.[0]).toMatchObject({ name: 'workspace', type: 'directory' });
    expect(entries?.[0].children?.map((entry) => entry.name)).toEqual(['docs', 'root.md']);
    expect(entries?.[0].children?.[0].children?.[0].name).toBe('a.md');
    const reopened = await adapter.openPath('workspace/root.md');
    expect(reopened).toMatchObject({ path: 'workspace/root.md', content: '# Root' });
  });

  it('persists recovery snapshots, recents, and settings in localStorage', async () => {
    const adapter = new BrowserFileAdapter();
    await adapter.saveRecovery({
      id: 'draft-1',
      documentPath: '/tmp/note.md',
      documentName: 'note.md',
      content: '草稿',
      savedAt: 100,
    });
    expect(await new BrowserFileAdapter().listRecovery()).toEqual([
      { id: 'draft-1', documentPath: '/tmp/note.md', documentName: 'note.md', content: '草稿', savedAt: 100 },
    ]);

    adapter.addRecent(info());
    adapter.addRecent(info('other.md'));
    expect(new BrowserFileAdapter().getRecents().map((entry) => entry.path)).toEqual(['other.md', '笔记.md']);
    adapter.saveSettings({ ...defaultSettings, theme: 'dark', fontSize: 18 });
    expect(new BrowserFileAdapter().loadSettings()).toMatchObject({ theme: 'dark', fontSize: 18 });

    window.localStorage.setItem('rypora.settings', JSON.stringify({ autosave: false, autosaveDelay: 2_500 }));
    expect(new BrowserFileAdapter().loadSettings()).toMatchObject({ autoSave: false, autoSaveDelay: 2_500 });

    await adapter.discardRecovery('draft-1');
    expect(await adapter.listRecovery()).toEqual([]);
  });

  it('stores recents without document content to avoid quota errors', () => {
    const adapter = new BrowserFileAdapter();
    adapter.addRecent({ ...info(), content: '非常大的文档内容' });
    const stored = JSON.parse(window.localStorage.getItem('rypora.recents') ?? '[]') as DocumentInfo[];
    expect(stored[0]).toMatchObject({ path: '笔记.md', content: '' });
  });

  it('evicts oldest recovery snapshots when storage quota is exceeded', async () => {
    const adapter = new BrowserFileAdapter();
    await adapter.saveRecovery({ id: 'old', documentPath: null, documentName: 'old.md', content: 'old', savedAt: 1 });
    await adapter.saveRecovery({ id: 'mid', documentPath: null, documentName: 'mid.md', content: 'mid', savedAt: 2 });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });

    await adapter.saveRecovery({ id: 'new', documentPath: null, documentName: 'new.md', content: 'new', savedAt: 3 });
    expect(setItem).toHaveBeenCalledTimes(2);
    expect((await adapter.listRecovery()).map((entry) => entry.id)).toEqual(['new', 'mid']);
  });

  it('does not claim to monitor external file changes', async () => {
    expect(await new BrowserFileAdapter().checkExternalChanges(info())).toBeNull();
    expect(await new BrowserFileAdapter().openPath('/tmp/note.md')).toBeNull();
  });
});

describe('native file adapter DTO bridge', () => {
  const metadataDto = { path: '/tmp/笔记.md', size: 6, modified_at_ms: 123, read_only: false };
  const documentDto = { path: '/tmp/笔记.md', content: '你好', has_bom: false, newline_style: 'lf', metadata: metadataDto };

  it('opens through the dialog plugin and maps read_document DTOs', async () => {
    nativeMocks.open.mockResolvedValue('/tmp/笔记.md');
    nativeMocks.invoke.mockResolvedValue(documentDto);
    const adapter = new NativeFileAdapter();

    expect(await adapter.openFile()).toMatchObject({ name: '笔记.md', path: '/tmp/笔记.md', content: '你好', size: 6, lastModified: 123 });
    expect(nativeMocks.invoke).toHaveBeenCalledWith('read_document', { path: '/tmp/笔记.md' });
    expect(adapter.isNative).toBe(true);
    nativeMocks.open.mockResolvedValue(null);
    expect(await adapter.openFile()).toBeNull();
    nativeMocks.invoke.mockResolvedValue(documentDto);
    expect(await adapter.openPath('/tmp/笔记.md')).toMatchObject({ content: '你好', path: '/tmp/笔记.md' });
    expect(nativeMocks.invoke).toHaveBeenLastCalledWith('read_document', { path: '/tmp/笔记.md' });
  });

  it('writes through typed write_document requests and maps save results', async () => {
    nativeMocks.invoke.mockResolvedValue({ path: '/tmp/笔记.md', bytes_written: 6, metadata: metadataDto });
    const adapter = new NativeFileAdapter();
    expect(await adapter.saveFile(info('/tmp/笔记.md'), '你好')).toMatchObject({ path: '/tmp/笔记.md', content: '你好', size: 6 });
    expect(nativeMocks.invoke).toHaveBeenCalledWith('write_document', { path: '/tmp/笔记.md', content: '你好' });
  });

  it('maps save-as, workspace, metadata, and recovery commands', async () => {
    const adapter = new NativeFileAdapter();
    nativeMocks.save.mockResolvedValue('/tmp/new.md');
    nativeMocks.invoke
      .mockResolvedValueOnce({ path: '/tmp/new.md', bytes_written: 3, metadata: { ...metadataDto, path: '/tmp/new.md' } })
      .mockResolvedValueOnce([{ path: '/tmp/new.md', name: 'new.md', kind: 'file' }])
      .mockResolvedValueOnce(metadataDto)
      .mockResolvedValueOnce([{ key: 'draft', snapshot: documentDto }])
      .mockResolvedValueOnce(undefined);

    expect(await adapter.saveAs(info(), 'new')).toMatchObject({ path: '/tmp/new.md' });
    nativeMocks.open.mockResolvedValue('/tmp');
    expect(await adapter.openWorkspace()).toEqual([{ path: '/tmp/new.md', name: 'new.md', type: 'file' }]);
    expect(nativeMocks.invoke).toHaveBeenCalledWith('list_workspace', { path: '/tmp' });
    expect(await adapter.metadata('/tmp/笔记.md')).toMatchObject({ path: '/tmp/笔记.md', size: 6, lastModified: 123 });
    expect(await adapter.listRecovery()).toMatchObject([{ id: 'draft', content: '你好' }]);

    await adapter.saveRecovery({ id: 'draft', documentPath: '/tmp/笔记.md', documentName: '笔记.md', content: '你好', savedAt: 123 });
    expect(nativeMocks.invoke).toHaveBeenCalledWith('save_recovery', {
      snapshot: { key: 'draft', snapshot: expect.objectContaining({ path: '/tmp/笔记.md', content: '你好' }) },
    });
    await adapter.discardRecovery('draft');
    expect(nativeMocks.invoke).toHaveBeenCalledWith('delete_recovery', { id: 'draft' });
  });

  it('maps untitled recovery records back to a null document path', async () => {
    nativeMocks.invoke.mockResolvedValue([
      {
        key: 'draft',
        snapshot: { ...documentDto, path: 'untitled:draft', metadata: { ...metadataDto, path: 'untitled:draft' } },
      },
    ]);
    const recovered = await new NativeFileAdapter().listRecovery();
    expect(recovered[0].documentPath).toBeNull();
    expect(recovered[0].documentName).toBe('Untitled.md');
  });

  it('reads large native documents in chunks and reports progress', async () => {
    nativeMocks.invoke.mockImplementation(async (command: string, args?: { offset?: number }) => {
      if (command === 'document_metadata') return { ...metadataDto, size: 2_000_000 };
      if (command === 'begin_document_read') return { token: 'read-1', path: '/tmp/large.md', size: 2_000_000, modifiedAtMs: 123 };
      if (command === 'read_document_chunk') {
        return args?.offset === 0
          ? { content: '# 大', nextOffset: 5, done: false }
          : { content: '文档', nextOffset: 8, done: true };
      }
      if (command === 'end_document_read') return undefined;
      throw new Error(`unexpected command: ${command}`);
    });
    const progress = vi.fn();
    window.addEventListener('rypora:open-progress', progress);
    const opened = await new NativeFileAdapter().openPath('/tmp/large.md');
    window.removeEventListener('rypora:open-progress', progress);
    expect(opened).toMatchObject({ path: '/tmp/large.md', content: '# 大文档', size: 2_000_000 });
    expect(nativeMocks.invoke).toHaveBeenCalledWith('read_document_chunk', { token: 'read-1', offset: 0 });
    expect(nativeMocks.invoke).toHaveBeenCalledWith('read_document_chunk', { token: 'read-1', offset: 5 });
    expect(nativeMocks.invoke).toHaveBeenCalledWith('end_document_read', { token: 'read-1' });
    expect(progress).toHaveBeenCalled();
  });

  it('writes large native documents in chunks and commits atomically', async () => {
    const content = 'a'.repeat(1_000_001);
    nativeMocks.invoke.mockImplementation(async (command: string) => {
      if (command === 'begin_document_write') return 'write-1';
      if (command === 'write_document_chunk') return undefined;
      if (command === 'commit_document_write') {
        return { path: '/tmp/笔记.md', bytes_written: content.length, metadata: metadataDto };
      }
      throw new Error(`unexpected command: ${command}`);
    });
    const saved = await new NativeFileAdapter().saveFile(info('/tmp/笔记.md'), content);
    const chunks = nativeMocks.invoke.mock.calls.filter(([command]) => command === 'write_document_chunk');
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.reduce((sum, [, args]) => sum + args.content.length, 0)).toBe(content.length);
    expect(nativeMocks.invoke).toHaveBeenCalledWith('commit_document_write', { token: 'write-1' });
    expect(saved.content).toBe(content);
  });

  it('selects the native adapter only when Tauri internals are present', () => {
    expect(createFileAdapter()).toBeInstanceOf(BrowserFileAdapter);
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    expect(createFileAdapter()).toBeInstanceOf(NativeFileAdapter);
  });
});
