<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import type { EditorMode } from '../lib/types';
  import type { FormatType } from '../lib/editor';
  const dispatch = createEventDispatcher<{
    new: void;
    open: void;
    save: void;
    saveAs: void;
    undo: void;
    redo: void;
    mode: { mode: EditorMode };
    format: { format: FormatType };
    find: void;
    settings: void;
    about: void;
    sidebar: void;
    outline: void;
  }>();
  export let mode: EditorMode = 'source';
  export let dirty = false;
  export let canUndo = false;
  export let canRedo = false;
  export let sidebarVisible = true;
  export let outlineVisible = true;
</script>

<header class="menubar" aria-label="应用菜单">
  <div class="menu-group">
    <button title="新建文档 ⌘N" onclick={() => dispatch('new')}>新建</button>
    <button title="打开文件 ⌘O" onclick={() => dispatch('open')}>打开</button>
    <button title="保存 ⌘S" onclick={() => dispatch('save')}>保存</button>
    <button title="另存为 ⇧⌘S" onclick={() => dispatch('saveAs')}>另存为</button>
  </div>
  <div class="menu-group">
    <button aria-label="撤销" title="撤销 ⌘Z" disabled={!canUndo} onclick={() => dispatch('undo')}>撤销</button>
    <button aria-label="重做" title="重做 ⇧⌘Z" disabled={!canRedo} onclick={() => dispatch('redo')}>重做</button>
  </div>
  <div class="format-group" aria-label="格式工具">
    <button aria-label="粗体" title="粗体 ⌘B" onclick={() => dispatch('format', { format: 'bold' })}><strong>B</strong></button>
    <button aria-label="斜体" title="斜体 ⌘I" onclick={() => dispatch('format', { format: 'italic' })}><em>I</em></button>
    <button aria-label="删除线" title="删除线" onclick={() => dispatch('format', { format: 'strike' })}><s>S</s></button>
    <button aria-label="行内代码" title="行内代码" onclick={() => dispatch('format', { format: 'inlineCode' })}>‹›</button>
    <button aria-label="链接" title="链接 ⌘K" onclick={() => dispatch('format', { format: 'link' })}>链接</button>
    <button aria-label="引用" title="引用" onclick={() => dispatch('format', { format: 'quote' })}>❝</button>
    <button aria-label="无序列表" title="无序列表" onclick={() => dispatch('format', { format: 'bullet' })}>• 列表</button>
    <button aria-label="有序列表" title="有序列表" onclick={() => dispatch('format', { format: 'ordered' })}>1. 列表</button>
    <button aria-label="任务列表" title="任务列表" onclick={() => dispatch('format', { format: 'task' })}>☑ 任务</button>
    <button aria-label="代码块" title="代码块" onclick={() => dispatch('format', { format: 'codeBlock' })}>代码块</button>
    <button aria-label="表格" title="表格" onclick={() => dispatch('format', { format: 'table' })}>表格</button>
  </div>
  <div class="menu-spacer"></div>
  <div class="mode-switch" role="group" aria-label="编辑模式">
    <button class:active={mode === 'source'} aria-pressed={mode === 'source'} onclick={() => dispatch('mode', { mode: 'source' })}>源码</button>
    <button class:active={mode === 'read'} aria-pressed={mode === 'read'} onclick={() => dispatch('mode', { mode: 'read' })}>阅读</button>
  </div>
  <div class="menu-group">
    <button aria-label="查找" title="查找 ⌘F" onclick={() => dispatch('find')}>查找</button>
    <button aria-label="切换侧边栏" title="切换侧边栏 ⇧⌘L" aria-pressed={sidebarVisible} onclick={() => dispatch('sidebar')}>侧边栏</button>
    <button aria-label="切换大纲" title="切换大纲" aria-pressed={outlineVisible} onclick={() => dispatch('outline')}>大纲</button>
    <button aria-label="设置" title="设置" onclick={() => dispatch('settings')}>设置</button>
    <button aria-label="关于 Rypora" title="关于 Rypora" onclick={() => dispatch('about')}>关于</button>
  </div>
  {#if dirty}<span class="dirty-dot" title="有未保存更改" aria-label="有未保存更改">●</span>{/if}
</header>
