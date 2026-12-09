<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  const dispatch = createEventDispatcher<{
    new: void;
    open: void;
    folder: void;
    recent: { path: string };
  }>();
  export let recents: string[] = [];
</script>

<section class="welcome" aria-labelledby="welcome-title">
  <div class="welcome-card">
    <img class="brand-logo" src="/logo.png" alt="Rypora 标志" />
    <h1 id="welcome-title">Rypora</h1>
    <p class="welcome-subtitle">本地优先的 Markdown 写作与阅读</p>
    <div class="welcome-actions">
      <button class="primary" onclick={() => dispatch('new')}>新建文档</button>
      <button onclick={() => dispatch('open')}>打开文件</button>
      <button onclick={() => dispatch('folder')}>打开文件夹</button>
    </div>
    {#if recents.length > 0}
      <div class="recent-list">
        <h2>最近打开</h2>
        {#each recents.slice(0, 6) as path (path)}
          <button class="recent-item" onclick={() => dispatch('recent', { path })} title={path}>
            <span>{path.split('/').pop()}</span>
            <small>{path}</small>
          </button>
        {/each}
      </div>
    {/if}
    <p class="shortcut-hint">⌘N 新建 · ⌘O 打开 · ⌘S 保存 · ⌘/ 切换源码</p>
  </div>
</section>
