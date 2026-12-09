export type EditorMode = 'source' | 'read';
export type Theme = 'light' | 'dark' | 'system';
export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error';

export interface DocumentInfo {
  id: string;
  name: string;
  path: string | null;
  content: string;
  lastModified: number | null;
  size: number;
}

export interface DocumentMetadata {
  path: string;
  size: number;
  lastModified: number | null;
}

export interface WorkspaceEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  children?: WorkspaceEntry[];
}

export interface RecoverySnapshot {
  id: string;
  documentPath: string | null;
  documentName: string;
  content: string;
  savedAt: number;
}

export interface Settings {
  theme: Theme;
  editorMode: EditorMode;
  fontSize: number;
  lineHeight: number;
  spellCheck: boolean;
  autoSave?: boolean;
  autoSaveDelay?: number;
  /** Legacy storage keys retained for settings migration. */
  autosave?: boolean;
  autosaveDelay?: number;
  showLineNumbers: boolean;
  wordWrap: boolean;
}

export interface FileAdapter {
  readonly isNative: boolean;
  openFile(): Promise<DocumentInfo | null>;
  openPath(path: string): Promise<DocumentInfo | null>;
  saveFile(info: DocumentInfo | null, content: string): Promise<DocumentInfo>;
  saveAs(info: DocumentInfo | null, content: string): Promise<DocumentInfo | null>;
  openWorkspace(): Promise<WorkspaceEntry[] | null>;
  metadata(path: string): Promise<DocumentMetadata | null>;
  listRecovery(): Promise<RecoverySnapshot[]>;
  saveRecovery(snapshot: RecoverySnapshot): Promise<void>;
  discardRecovery(id: string): Promise<void>;
}
