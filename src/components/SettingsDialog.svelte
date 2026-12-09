<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import type { Settings, Theme } from '../lib/types';
  const dispatch = createEventDispatcher<{ close: void; change: { settings: Settings } }>();
  export let settings: Settings;
  const themes: { value: Theme; label: string }[] = [
    { value: 'light', label: '浅色' },
    { value: 'dark', label: '深色' },
    { value: 'system', label: '跟随系统' }
  ];
</script>

<div class="modal-backdrop" role="presentation">
  <div class="dialog settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
    <header><h2 id="settings-title">设置</h2><button aria-label="关闭设置" onclick={() => dispatch('close')}>×</button></header>
    <div class="settings-section">
      <h3>外观</h3>
      <div class="theme-options" role="group" aria-label="主题">
        {#each themes as theme (theme.value)}
          <button class:active={settings.theme === theme.value} aria-pressed={settings.theme === theme.value} onclick={() => dispatch('change', { settings: { ...settings, theme: theme.value } })}>{theme.label}</button>
        {/each}
      </div>
    </div>
    <div class="settings-section">
      <h3>编辑器</h3>
      <label>字体大小 <input type="number" min="12" max="32" value={settings.fontSize} oninput={(event) => dispatch('change', { settings: { ...settings, fontSize: Number(event.currentTarget.value) } })} /></label>
      <label>行高 <input type="number" min="1.2" max="2.4" step="0.1" value={settings.lineHeight} oninput={(event) => dispatch('change', { settings: { ...settings, lineHeight: Number(event.currentTarget.value) } })} /></label>
      <label class="checkbox-label"><input type="checkbox" checked={settings.spellCheck} onchange={(event) => dispatch('change', { settings: { ...settings, spellCheck: event.currentTarget.checked } })} /> 拼写检查</label>
      <label class="checkbox-label"><input type="checkbox" checked={settings.wordWrap} onchange={(event) => dispatch('change', { settings: { ...settings, wordWrap: event.currentTarget.checked } })} /> 自动换行</label>
    </div>
    <div class="settings-section">
      <h3>文件</h3>
      <label class="checkbox-label"><input type="checkbox" checked={settings.autoSave} onchange={(event) => dispatch('change', { settings: { ...settings, autoSave: event.currentTarget.checked } })} /> 自动保存恢复快照</label>
      <label>自动保存延迟（毫秒） <input type="number" min="500" max="10000" step="500" value={settings.autoSaveDelay} oninput={(event) => dispatch('change', { settings: { ...settings, autoSaveDelay: Number(event.currentTarget.value) } })} /></label>
      <p class="settings-note">Markdown 始终保存为 UTF-8，并保留原有 LF / CRLF 换行。</p>
    </div>
  </div>
</div>
