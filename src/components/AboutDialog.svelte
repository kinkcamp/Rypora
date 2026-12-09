<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  const dispatch = createEventDispatcher<{ close: void }>();
</script>

<div class="modal-backdrop" role="presentation">
  <div class="dialog about-dialog" role="dialog" aria-modal="true" aria-labelledby="about-title">
    <header><h2 id="about-title">关于 Rypora</h2><button aria-label="关闭关于" onclick={() => dispatch('close')}>×</button></header>
    <div class="about-brand"><img class="brand-logo" src="/logo.png" alt="Rypora 标志" /><h3>Rypora</h3><p>0.1.0</p></div>
    <p>本地优先、离线可用的 Markdown 写作与阅读工具。</p>
    <dl><dt>技术</dt><dd>Rust · Tauri 2 · Svelte 5</dd><dt>数据</dt><dd>普通 Markdown 文件，无云同步</dd><dt>许可证</dt><dd>待项目所有者确认</dd></dl>
  </div>
</div>
