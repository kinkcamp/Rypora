<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  const dispatch = createEventDispatcher<{
    query: { value: string };
    replacement: { value: string };
    next: void;
    previous: void;
    replace: void;
    replaceAll: void;
    close: void;
  }>();
  export let query = '';
  export let replacement = '';
  export let matchCount = 0;
  export let currentMatch = 0;
</script>

<div class="find-bar" role="search" aria-label="查找和替换">
  <label>查找 <input aria-label="查找内容" value={query} oninput={(event) => dispatch('query', { value: event.currentTarget.value })} /></label>
  <span class="match-count">{matchCount === 0 ? '无匹配' : `${currentMatch + 1}/${matchCount}`}</span>
  <button title="上一个" onclick={() => dispatch('previous')}>↑</button>
  <button title="下一个" onclick={() => dispatch('next')}>↓</button>
  <label>替换为 <input aria-label="替换为" value={replacement} oninput={(event) => dispatch('replacement', { value: event.currentTarget.value })} /></label>
  <button onclick={() => dispatch('replace')}>替换</button>
  <button onclick={() => dispatch('replaceAll')}>全部替换</button>
  <button title="关闭" onclick={() => dispatch('close')}>×</button>
</div>
