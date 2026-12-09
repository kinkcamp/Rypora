<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import type { Heading } from '../lib/editor';
  const dispatch = createEventDispatcher<{ jump: { line: number; index: number; text: string } }>();
  export let headings: Heading[] = [];
  export let documentName = '未命名文档';
  export let documentPath: string | null = null;
  export let words = 0;
  export let characters = 0;
  export let paragraphs = 0;
</script>

<aside class="outline-panel" aria-label="文档大纲">
  <div class="panel-heading"><strong>大纲</strong></div>
  {#if headings.length === 0}
    <p class="panel-empty">输入标题后显示大纲</p>
  {:else}
    <!--
      Keyed by position, not by slug: editing a heading changes its slug, and a
      slug key would make Svelte tear down and rebuild the whole list (tens of
      thousands of nodes on a large document) and reset the panel's scroll
      position. Positional keys update text in place and keep the scroll offset.
    -->
    <nav class="outline-list">
      {#each headings as heading, index (index)}
        <button
          style:padding-left={`${10 + (heading.level - 1) * 10}px`}
          onclick={() => dispatch('jump', { line: heading.line, index, text: heading.text })}
        >
          H{heading.level} {heading.text || '未命名标题'}
        </button>
      {/each}
    </nav>
  {/if}
  <div class="document-info">
    <h2>文档信息</h2>
    <dl>
      <dt>文件名</dt><dd>{documentName}</dd>
      <dt>路径</dt><dd title={documentPath ?? ''}>{documentPath ?? '尚未保存'}</dd>
      <dt>字数</dt><dd>{words}</dd>
      <dt>字符数</dt><dd>{characters}</dd>
      <dt>段落数</dt><dd>{paragraphs}</dd>
      <dt>编码</dt><dd>UTF-8</dd>
    </dl>
  </div>
</aside>
