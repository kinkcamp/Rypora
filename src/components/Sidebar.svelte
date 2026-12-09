<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import type { WorkspaceEntry } from '../lib/types';
  const dispatch = createEventDispatcher<{ open: { path: string }; folder: void; refresh: void }>();
  export let entries: WorkspaceEntry[] = [];
  export let currentPath: string | null = null;
  export let workspaceName = '工作区';
  /** Hidden instead of unmounted: rebuilding the tree on every mode switch costs more than keeping it. */
  export let hidden = false;
</script>

<aside class="sidebar" class:hidden aria-label="文件侧边栏">
  <div class="panel-heading">
    <div><strong>{workspaceName}</strong><small>文件</small></div>
    <button title="刷新" onclick={() => dispatch('refresh')}>刷新</button>
  </div>
  {#if entries.length === 0}
    <div class="sidebar-empty">
      <p>尚未打开文件夹</p>
      <button onclick={() => dispatch('folder')}>打开文件夹</button>
    </div>
  {:else}
    <nav class="file-tree" aria-label="工作区文件">
      {#each entries as entry (entry.path)}
        {#if entry.type === 'directory'}
          <div class="tree-directory">▾ {entry.name}</div>
        {:else}
          <button
            class:selected={entry.path === currentPath}
            onclick={() => dispatch('open', { path: entry.path })}
            title={entry.path}
          >{entry.name}</button>
        {/if}
      {/each}
    </nav>
  {/if}
</aside>
