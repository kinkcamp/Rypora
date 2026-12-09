<script lang="ts">
  import type { EditorMode, SaveStatus } from '../lib/types';
  export let status: SaveStatus = 'saved';
  export let words = 0;
  export let characters = 0;
  export let line = 1;
  export let column = 1;
  export let mode: EditorMode = 'source';
  export let error: string | null = null;
  const labels: Record<SaveStatus, string> = {
    saved: '已保存',
    saving: '保存中…',
    unsaved: '未保存',
    error: '保存失败'
  };
</script>

<footer class="statusbar" aria-label="状态栏">
  <button class:error={status === 'error'} title={error ?? ''} onclick={() => status === 'error' && window.alert(error)}>{labels[status]}</button>
  <span>{words} 字</span><span>{characters} 字符</span>
  <div class="status-spacer"></div>
  <span>Ln {line}, Col {column}</span><span>UTF-8</span><span>LF / CRLF</span><span>{mode === 'source' ? '源码' : '阅读'}</span>
</footer>
