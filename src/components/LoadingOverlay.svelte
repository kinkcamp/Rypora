<script lang="ts">
  export let label = '正在加载…';
  /** 0–100, or null when the work reports no measurable progress. */
  export let progress: number | null = null;

  $: clamped = Math.min(100, Math.max(0, progress ?? 0));
</script>

<div class="loading-overlay" role="status" aria-live="polite">
  <div class="loading-card">
    <div class="spinner" aria-hidden="true"></div>
    <p class="loading-label">{label}</p>
    {#if progress !== null}
      <div class="loading-track"><div class="loading-bar" style:width={`${clamped}%`}></div></div>
      <p class="loading-percent">{Math.round(clamped)}%</p>
    {/if}
  </div>
</div>
