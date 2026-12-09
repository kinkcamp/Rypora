<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  const dispatch = createEventDispatcher<{ restore: void; discard: void }>();
  export let documentName = '未命名文档';
  export let savedAt = 0;
</script>

<div class="recovery-banner" role="alert">
  <div><strong>发现未保存的恢复内容</strong><span>{documentName} · {new Date(savedAt).toLocaleString()}</span></div>
  <button onclick={() => dispatch('restore')}>恢复</button>
  <button onclick={() => dispatch('discard')}>丢弃</button>
</div>
