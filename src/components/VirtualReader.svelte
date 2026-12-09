<script lang="ts">
  import { afterUpdate, onMount, tick } from 'svelte';
  import katex from 'katex';
  import 'katex/dist/katex.min.css';
  import { locateHeadingSection, type DocumentSection } from '../lib/markdown';

  export let sections: DocumentSection[] = [];
  export let enabled = true;
  /** Outline slugs in document order; used to give mounted headings anchor ids. */
  export let headings: { slug: string }[] = [];
  /** Set while the reader is hidden so its links cannot take focus or clicks. */
  export let inert = false;

  /**
   * Extra pixels kept mounted above and below the viewport.
   *
   * Budgeted in pixels, not in sections: with 8 KB slices a section is ~11,000 px
   * tall, so "4 sections of overscan" meant mounting tens of thousands of pixels
   * of offscreen content — several times the work actually needed.
   */
  const OVERSCAN_PX = 1_200;
  /** Fallback bytes-per-pixel before any section has been measured. */
  const DEFAULT_DENSITY = 45;
  const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6';
  /** Frames a jump may spend converging before it gives up. */
  const JUMP_ATTEMPTS = 8;

  let viewport: HTMLElement;
  let heights: number[] = [];
  let measured: Uint8Array = new Uint8Array(0);
  let offsets: number[] = [0];
  let start = 0;
  let end = 0;
  let density = DEFAULT_DENSITY;
  let scrollRaf = 0;
  let measureRaf = 0;
  let builtFor: DocumentSection[] | null = null;
  /**
   * Set while a programmatic jump owns the scroll position.
   *
   * `measureNow` normally shifts `scrollTop` by however much the estimates above
   * the viewport were wrong, which keeps reading steady while scrolling. During a
   * jump that correction fights the jump itself: the pane scrolled to the
   * estimate, the jump corrected it onto the heading, then the measurement moved
   * it again — the visible back-and-forth. Suppressing compensation while
   * `jumping` (heights are still recorded) leaves a single authoritative scroll.
   */
  let jumping = false;
  let jumpToken = 0;
  let resizeObserver: ResizeObserver | null = null;
  let lastWidth = 0;
  let lastHeight = 0;
  let lastScrollTop = 0;
  let wasEnabled = false;

  /**
   * Drop every measured height and re-estimate from the current density.
   *
   * A width change reflows every block, so measured heights are stale and the
   * offset table points at the wrong place: the mounted window can end up above
   * or below the viewport and the reader shows blank space until a scroll event
   * happens to recompute the range.
   */
  function invalidateHeights() {
    if (!viewport || heights.length === 0) return;
    measured.fill(0);
    reestimate();
    rebuildOffsets();
    updateRange();
    scheduleMeasure();
  }

  onMount(() => {
    lastWidth = viewport?.clientWidth ?? 0;
    lastHeight = viewport?.clientHeight ?? 0;
    resizeObserver = new ResizeObserver(() => {
      if (!viewport) return;
      const width = viewport.clientWidth;
      const height = viewport.clientHeight;
      if (width === lastWidth && height === lastHeight) return;
      lastWidth = width;
      lastHeight = height;
      invalidateHeights();
    });
    if (viewport) resizeObserver.observe(viewport);
    return () => {
      resizeObserver?.disconnect();
      if (enhanceTimer) clearTimeout(enhanceTimer);
    };
  });

  // Rebuild only when the section list identity changes; scrolling must stay cheap.
  //
  // Sections are deliberately kept mounted while the reader is hidden. Tearing them
  // down on every switch to source mode meant re-parsing and re-laying out the
  // visible HTML when switching back — ~150 ms on a 2 MB document. CSS already
  // hides this pane in source mode, and a hidden element never scrolls, so the
  // scroll bookkeeping cannot drift.
  $: if (viewport && enabled && sections !== builtFor) rebuild(sections);

  function estimate(section: DocumentSection): number {
    return Math.max(20, section.html.length / density);
  }

  function rebuildOffsets() {
    offsets = new Array(heights.length + 1);
    offsets[0] = 0;
    for (let index = 0; index < heights.length; index += 1) {
      offsets[index + 1] = offsets[index] + heights[index];
    }
  }

  function reestimate() {
    for (let index = 0; index < heights.length; index += 1) {
      if (!measured[index]) heights[index] = estimate(sections[index]);
    }
  }

  function rebuild(list: DocumentSection[]) {
    // A new section list invalidates every offset the jump loop is converging on.
    cancelJump();
    // Streaming append (same first block, more sections) must not yank the reader
    // back to the top while pages of a large document are still arriving.
    const streamingAppend =
      builtFor !== null &&
      builtFor.length > 0 &&
      list.length > builtFor.length &&
      list[0]?.html === builtFor[0]?.html;
    builtFor = list;
    heights = list.map(estimate);
    measured = new Uint8Array(list.length);
    rebuildOffsets();
    start = 0;
    end = 0;
    if (viewport && !streamingAppend) viewport.scrollTop = 0;
    updateRange();
  }

  /** Index of the last offset that is <= value. */
  function locate(value: number): number {
    let low = 0;
    let high = offsets.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (offsets[mid] <= value) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  function updateRange() {
    if (!viewport || heights.length === 0) return;
    const top = viewport.scrollTop;
    const bottom = top + viewport.clientHeight;
    // Fast scrolling outruns a fixed overscan; grow it with the last jump size.
    const overscan = OVERSCAN_PX + Math.min(4_000, Math.abs(top - lastScrollTop) * 2);
    const nextStart = Math.max(0, locate(Math.max(0, top - overscan)));
    const nextEnd = Math.min(heights.length, locate(bottom + overscan) + 1);
    if (nextStart !== start || nextEnd !== end) {
      start = nextStart;
      end = nextEnd;
      scheduleMeasure();
    }
  }

  function onScroll() {
    // Update the mounted window synchronously so a fast flick never paints a
    // frame without content; measuring stays batched to animation frames.
    updateRange();
    // Scrolling postpones the KaTeX/Mermaid pass until the reader is still.
    lastScrollAt = performance.now();
    scheduleEnhance();
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      updateRange();
      // Only the frame pass advances the baseline. Advancing it inside
      // `updateRange` made this second pass see a zero delta and collapse the
      // overscan the synchronous pass had just widened for the fast jump.
      lastScrollTop = viewport?.scrollTop ?? 0;
    });
  }

  /**
   * Measure mounted sections, refresh the density estimate for everything still
   * unmeasured, and compensate scrollTop so the reading position does not jump
   * when estimates above the viewport change.
   *
   * Runs two frames late on purpose: right after a width change the first
   * `getBoundingClientRect()` forces a synchronous reflow of everything that was
   * just invalidated (measured at ~61 ms on a 2 MB document). Waiting until the
   * browser has settled the layout makes the same reads nearly free.
   */
  function scheduleMeasure() {
    // A jump is converging on the target; rebuilding the offset table mid-flight
    // changes the spacer heights underneath it and pushes the pane back off the
    // heading. The jump measures what it landed on when it settles instead.
    if (measureRaf || jumping) return;
    measureRaf = requestAnimationFrame(() => {
      measureRaf = requestAnimationFrame(() => {
        measureRaf = 0;
        measureNow();
      });
    });
  }

  function measureNow(compensate = true) {
    if (!viewport) return;
    const nodes = viewport.querySelectorAll<HTMLElement>('.v-section');
    if (nodes.length === 0) return;

    const scrollTop = viewport.scrollTop;
    const anchor = locate(scrollTop);
    // Where the viewport sits inside the anchor section. Its own start offset is
    // all that decides where that content is painted, so preserving
    // `offset + depth` preserves exactly what the user is looking at.
    const depthInAnchor = Math.max(0, scrollTop - (offsets[anchor] ?? 0));

    let bytes = 0;
    let pixels = 0;

    nodes.forEach((node, index) => {
      const section = start + index;
      if (section >= heights.length) return;
      const actual = node.getBoundingClientRect().height;
      if (actual <= 0) return;
      bytes += sections[section].html.length;
      pixels += actual;
      heights[section] = actual;
      measured[section] = 1;
    });

    if (pixels > 0) density = bytes / pixels;
    reestimate();
    rebuildOffsets();
    // Never fight a jump in progress; the jump sets the final position itself.
    if (compensate && !jumping) {
      // Re-estimating the unmeasured sections above the viewport (new density)
      // moves the anchor's start offset without re-laying out the anchor itself.
      // Correcting by that delta is what keeps the reading position still; the
      // previous version only summed measured sections *before* the anchor and
      // therefore missed the anchor's own shift, which made every outline jump
      // end a few thousand pixels away from its heading.
      const next = (offsets[anchor] ?? 0) + depthInAnchor;
      if (Math.abs(next - scrollTop) >= 1) viewport.scrollTop = Math.max(0, next);
    }
    updateRange();
  }

  function cancelJump() {
    // Invalidates any loop still awaiting a tick or a frame.
    jumpToken += 1;
    jumping = false;
    // Drop a measurement that was queued just before the jump: it would rebuild
    // the offset table (and the spacers above) underneath the converging jump.
    if (measureRaf) {
      cancelAnimationFrame(measureRaf);
      measureRaf = 0;
    }
  }

  /** Heading element for a located target, or null while it is not mounted. */
  function anchorElement(
    target: { section: number; local: number },
    expectedText?: string
  ): HTMLElement | null {
    if (!viewport) return null;
    const node = viewport.querySelectorAll<HTMLElement>('.v-section')[target.section - start];
    if (!node) return null;
    const candidates = node.querySelectorAll<HTMLElement>(HEADING_SELECTOR);
    let anchor = candidates[target.local] ?? node;
    if (expectedText && anchor !== node && anchor.textContent?.trim() !== expectedText) {
      // Safety net: if the per-section heading counts ever drift from the
      // outline's own list, land on the heading whose text actually matches
      // rather than on whatever happens to sit at the computed position.
      const exact = Array.from(candidates).find(
        (element) => element.textContent?.trim() === expectedText
      );
      if (exact) anchor = exact;
    }
    return anchor;
  }

  /** Distance from the top of the visible area to `element`, in CSS pixels. */
  function topOffset(element: HTMLElement): number {
    if (!viewport) return 0;
    return Math.round(
      element.getBoundingClientRect().top - viewport.getBoundingClientRect().top
    );
  }

  /**
   * Scroll so the heading at `headingIndex` sits at the top of the viewport.
   *
   * Heights of sections far from the viewport are estimates (`bytes / density`),
   * so `offsets` alone cannot land on a block. The jump lands on the owning
   * section by estimate, then corrects using the heading's own on-screen
   * position until it is within a pixel.
   *
   * All of it happens inside one task: `await tick()` flushes the re-rendered
   * window as a microtask and the browser paints only afterwards. The earlier
   * version spread the steps across `requestAnimationFrame` calls, so every
   * intermediate position was painted — that is the repeated scrolling and
   * flicker seen on each click.
   *
   * `scrollIntoView` is deliberately not used: it also scrolls ancestor scroll
   * containers (the app shell and the document), producing a second, competing
   * scroll on every click.
   */
  export async function revealHeading(headingIndex: number, expectedText?: string): Promise<void> {
    cancelJump();
    if (!viewport) return;
    const token = jumpToken;

    // The reader may still be rendering when a document was just opened in read
    // mode; wait for it instead of silently doing nothing.
    for (let wait = 0; wait < 60; wait += 1) {
      if (token !== jumpToken || !viewport) return;
      if (sections.length > 0 && heights.length > 0) break;
      await nextFrame();
    }

    const target = locateHeadingSection(sections, headingIndex);
    if (!target) return;

    jumping = true;
    for (let pass = 0; pass < JUMP_ATTEMPTS; pass += 1) {
      if (pass === 0) viewport.scrollTop = offsets[target.section] ?? 0;
      updateRange();
      // Flush the re-rendered window before measuring; microtasks run before
      // paint, so the estimate hop is never shown.
      await tick();
      if (token !== jumpToken || !viewport) break;

      const anchor = anchorElement(target, expectedText);
      if (!anchor) {
        // The estimate put the window past the target; re-anchor and retry.
        viewport.scrollTop = offsets[target.section] ?? viewport.scrollTop;
        continue;
      }
      const delta = topOffset(anchor);
      if (Math.abs(delta) <= 1) break;
      viewport.scrollTop += delta;
    }

    // A newer click or a rebuild took over; `cancelJump` already released the
    // suppress flag, so there is nothing left to settle here.
    if (token !== jumpToken || !viewport) return;

    jumping = false;
    // Settle the offset table (the block landed on was never measured), then
    // verify once more: settling can move the anchor's start by a few pixels.
    measureNow();
    updateRange();
    await tick();
    if (token !== jumpToken || !viewport) return;
    const anchor = anchorElement(target, expectedText);
    if (anchor) {
      const delta = topOffset(anchor);
      if (Math.abs(delta) > 1) viewport.scrollTop += delta;
    }
  }

  function nextFrame(): Promise<void> {
    return new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
  }

  export function scrollToTop() {
    cancelJump();
    viewport?.scrollTo({ top: 0 });
  }

  /**
   * KaTeX and Mermaid cost tens of milliseconds per section, so they stay off
   * the scroll path and run only once the reader has been still for a moment.
   * Running them inline left the compositor ahead of the main thread, which
   * painted blank space until the pass caught up.
   */
  const ENHANCE_IDLE_MS = 160;
  let enhanceTimer: ReturnType<typeof setTimeout> | null = null;
  let enhancing = false;
  let enhanceAgain = false;
  let lastScrollAt = 0;
  let mermaidSeq = 0;
  let mermaidModule: Promise<typeof import('mermaid')['default']> | null = null;

  /** True while the reader is still being scrolled; enhancement must yield. */
  function scrolling(): boolean {
    return performance.now() - lastScrollAt < ENHANCE_IDLE_MS;
  }

  // Driven from `afterUpdate` rather than a `$:` block: the enhance pass touches
  // `viewport` (scroll targets, replaced nodes), and a reactive statement that
  // reads it and calls a function which may write it trips the loop guard.
  afterUpdate(() => {
    if (viewport && visible.length > 0) scheduleEnhance();
    // Heights measured while hidden are zero-height reads; re-estimate on show.
    if (enabled && !wasEnabled) invalidateHeights();
    wasEnabled = enabled;
  });

  function scheduleEnhance() {
    if (enhanceTimer) clearTimeout(enhanceTimer);
    enhanceTimer = setTimeout(() => {
      enhanceTimer = null;
      void runEnhance();
    }, ENHANCE_IDLE_MS);
  }

  async function runEnhance() {
    // One pass at a time: `enhance` awaits Mermaid, so without this guard a burst
    // of updates stacked several concurrent passes over the same nodes.
    if (enhancing) {
      enhanceAgain = true;
      return;
    }
    enhancing = true;
    try {
      do {
        enhanceAgain = false;
        if (await enhance()) scheduleMeasure();
      } while (enhanceAgain);
    } finally {
      enhancing = false;
    }
  }

  function mermaidApi(): Promise<typeof import('mermaid')['default']> {
    mermaidModule ??= import('mermaid').then((module) => {
      const mermaid = module.default;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
      return mermaid;
    });
    return mermaidModule;
  }

  function headingBase(sectionIndex: number): number {
    let total = 0;
    for (let index = 0; index < sectionIndex && index < sections.length; index += 1) {
      total += sections[index].headings;
    }
    return total;
  }

  function enhanceHeadings(node: HTMLElement, base: number) {
    node.querySelectorAll<HTMLElement>(HEADING_SELECTOR).forEach((heading, local) => {
      const slug = headings[base + local]?.slug;
      if (slug && heading.id !== slug) heading.id = slug;
    });
  }

  function enhanceMath(node: HTMLElement): boolean {
    let changed = false;
    node.querySelectorAll<HTMLElement>('[data-math-style]').forEach((element) => {
      if (element.dataset.ryporaEnhanced) return;
      element.dataset.ryporaEnhanced = 'true';
      changed = true;
      const displayMode = element.getAttribute('data-math-style') === 'display';
      try {
        element.innerHTML = katex.renderToString(element.textContent ?? '', { displayMode, throwOnError: false });
      } catch (error) {
        element.classList.add('math-error');
        element.title = error instanceof Error ? error.message : String(error);
      }
    });
    return changed;
  }

  async function enhanceMermaid(node: HTMLElement): Promise<boolean> {
    let changed = false;
    const blocks = node.querySelectorAll<HTMLElement>('pre > code.language-mermaid');
    for (const code of Array.from(blocks)) {
      // A pass that started while the reader was still must yield as soon as
      // scrolling resumes; the next idle pass picks up what is left.
      if (scrolling()) break;
      const pre = code.parentElement;
      if (!pre || pre.dataset.ryporaEnhanced) continue;
      pre.dataset.ryporaEnhanced = 'true';
      const source = code.textContent ?? '';
      try {
        const mermaid = await mermaidApi();
        mermaidSeq += 1;
        const { svg } = await mermaid.render(`rypora-mermaid-${mermaidSeq}`, source);
        const wrapper = document.createElement('div');
        wrapper.className = 'mermaid-rendered';
        wrapper.innerHTML = svg;
        pre.replaceWith(wrapper);
        changed = true;
      } catch (error) {
        const note = document.createElement('p');
        note.className = 'mermaid-error';
        note.textContent = `图表渲染失败：${error instanceof Error ? error.message : String(error)}`;
        pre.after(note);
        changed = true;
      }
    }
    return changed;
  }

  function enhanceLinks(node: HTMLElement) {
    node.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach((anchor) => {
      if (anchor.dataset.ryporaLink) return;
      anchor.dataset.ryporaLink = 'true';
      anchor.addEventListener('click', (event) => {
        event.preventDefault();
        const raw = anchor.getAttribute('href')?.slice(1) ?? '';
        let target = raw;
        try {
          target = decodeURIComponent(raw);
        } catch {
          // keep the raw fragment when it is not percent-encoded
        }
        const index = headings.findIndex((heading) => heading.slug === target);
        if (index >= 0) void revealHeading(index);
      });
    });
  }

  /** True when the pass changed layout, so the measured heights are stale. */
  async function enhance(): Promise<boolean> {
    if (!viewport) return false;
    let changed = false;
    const nodes = viewport.querySelectorAll<HTMLElement>('.v-section');
    for (const [offset, node] of Array.from(nodes).entries()) {
      if (scrolling()) break;
      const sectionIndex = start + offset;
      enhanceHeadings(node, headingBase(sectionIndex));
      changed = enhanceMath(node) || changed;
      enhanceLinks(node);
      changed = (await enhanceMermaid(node)) || changed;
    }
    return changed;
  }

  $: visible = sections.slice(start, end);
  $: topSpacer = offsets[start] ?? 0;
  $: bottomSpacer = (offsets[offsets.length - 1] ?? 0) - (offsets[end] ?? 0);
</script>

<section bind:this={viewport} class="preview-pane" on:scroll={onScroll} aria-label="Markdown 预览" {inert}>
  {#if sections.length === 0}
    <div class="reader-pending" role="status">正在渲染文档…</div>
  {/if}
  <article class="markdown-body">
    <div class="v-spacer" style:height={`${topSpacer}px`} aria-hidden="true"></div>
    {#each visible as section, index (start + index)}
      <!-- HTML comes from the Rust renderer or DOMPurify; never from raw input. -->
      <!-- eslint-disable-next-line svelte/no-at-html-tags -->
      <div class="v-section" data-section={start + index}>
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html section.html}
      </div>
    {/each}
    <div class="v-spacer" style:height={`${bottomSpacer}px`} aria-hidden="true"></div>
  </article>
</section>
