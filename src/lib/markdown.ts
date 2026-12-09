import DOMPurify from 'dompurify';
import { marked } from 'marked';

export { extractHeadings } from './editor';
export type { Heading } from './editor';

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

/** Heading entry returned by the native renderer. */
export interface RenderedHeading {
  level: number;
  text: string;
  slug: string;
  line: number;
}

/** One virtualized slice of rendered HTML plus how many headings it owns. */
export interface DocumentSection {
  html: string;
  headings: number;
}

/** Result of rendering a whole document through the Rust pipeline. */
export interface RenderedDocument {
  sections: DocumentSection[];
  headings: RenderedHeading[];
  html_bytes: number;
}

export function isNativeRuntime(): boolean {
  return Boolean((globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

let invokePromise: Promise<Invoke> | null = null;

function nativeInvoke(): Promise<Invoke> {
  invokePromise ??= import('@tauri-apps/api/core').then((module) => module.invoke as Invoke);
  return invokePromise;
}

/**
 * Browser-mode rendering: parse without resolving resources, then sanitize.
 * Relative image sources remain relative; rendering never performs network I/O.
 */
export function renderMarkdown(source: string): string {
  const parsed = marked.parse(source, { gfm: true, breaks: false, async: false }) as string;
  return DOMPurify.sanitize(parsed, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'base', 'meta', 'link'],
    SANITIZE_NAMED_PROPS: true,
  });
}

/**
 * Render through the Rust `comrak` pipeline in the desktop build (~30x faster than
 * marked + DOMPurify on large documents). The Rust renderer already drops raw HTML,
 * blocks remote images, and strips unsafe link schemes, so no second sanitize pass
 * is needed.
 */
export async function renderMarkdownAsync(source: string): Promise<string> {
  if (!isNativeRuntime()) return Promise.resolve(renderMarkdown(source));
  const invoke = await nativeInvoke();
  return invoke<string>('render_markdown', { markdown: source });
}

/**
 * Render a whole document once in Rust, returning virtualized HTML sections plus
 * every heading. The full buffer always comes back — nothing is capped by size;
 * the reader only materializes the sections near the viewport.
 *
 * Returns `null` in browser mode, where the caller should use
 * {@link renderMarkdown} plus {@link splitHtmlSections}.
 */
export async function renderDocumentAsync(source: string): Promise<RenderedDocument | null> {
  if (!isNativeRuntime()) return null;
  const invoke = await nativeInvoke();
  return invoke<RenderedDocument>('render_markdown_document', { markdown: source });
}

const VOID_TAGS = new Set([
  'br', 'hr', 'img', 'input', 'meta', 'link', 'wbr',
  'source', 'track', 'area', 'col', 'embed', 'param'
]);

function isAlphanumeric(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isHeadingTag(name: string): boolean {
  return name.length === 2 && name.charCodeAt(0) === 104 /* h */ && name.charCodeAt(1) >= 49 && name.charCodeAt(1) <= 54;
}

/**
 * Browser-mode equivalent of the Rust `split_html_sections`.
 *
 * Splits on top-level block boundaries and records how many headings each slice
 * owns. Comrak and marked both escape `<`/`>` inside text, so scanning for tag
 * delimiters is safe, and every cut lands on an ASCII tag boundary.
 */
/**
 * Section, plus offset inside it, that owns a document-wide heading index.
 *
 * Sections carry their own heading count, so the outline index maps onto a slice
 * by accumulating counts. Two rules matter for click accuracy: a slice with no
 * headings must not consume the index that belongs to the next one, and the
 * counts must include nested headings (blockquote, list, footnote), because that
 * is what the outline lists.
 */
export function locateHeadingSection(
  sections: DocumentSection[],
  headingIndex: number
): { section: number; local: number } | null {
  if (headingIndex < 0) return null;
  let accumulated = 0;
  for (let index = 0; index < sections.length; index += 1) {
    const count = sections[index].headings;
    if (count > 0 && headingIndex < accumulated + count) {
      return { section: index, local: headingIndex - accumulated };
    }
    accumulated += count;
  }
  return null;
}

export function splitHtmlSections(html: string, target = 8_192): DocumentSection[] {
  const sections: DocumentSection[] = [];
  const length = html.length;
  let depth = 0;
  let sectionStart = 0;
  let headings = 0;
  let index = 0;

  const cut = () => {
    sections.push({ html: html.slice(sectionStart, index), headings });
    sectionStart = index;
    headings = 0;
  };

  while (index < length) {
    if (html.charCodeAt(index) !== 60 /* < */) {
      index += 1;
      continue;
    }

    if (html.startsWith('<!--', index)) {
      const end = html.indexOf('-->', index);
      if (end === -1) break;
      index = end + 3;
      if (depth === 0 && index - sectionStart >= target) cut();
      continue;
    }

    const tagEnd = html.indexOf('>', index);
    if (tagEnd === -1) break;
    const end = tagEnd + 1;

    if (html.charCodeAt(index + 1) === 47 /* / */) {
      depth = Math.max(0, depth - 1);
      index = end;
      if (depth === 0 && index - sectionStart >= target) cut();
      continue;
    }

    let nameEnd = index + 1;
    while (nameEnd + 1 < end && isAlphanumeric(html.charCodeAt(nameEnd))) nameEnd += 1;
    const name = html.slice(index + 1, nameEnd).toLowerCase();
    const selfClosing = html[end - 2] === '/';
    if (!selfClosing && !VOID_TAGS.has(name)) {
      // Headings are counted at any depth: the outline list descends into
      // blockquotes, lists and footnotes, so counting only top-level headings
      // made the per-section index drift and click targeting miss.
      if (isHeadingTag(name)) headings += 1;
      depth += 1;
    }
    index = end;
    if (depth === 0 && index - sectionStart >= target) cut();
  }

  if (sectionStart < length) sections.push({ html: html.slice(sectionStart), headings });
  if (sections.length === 0) sections.push({ html: '', headings: 0 });
  return sections;
}

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (!(node instanceof HTMLImageElement)) return;
  const source = node.getAttribute('src') ?? '';
  if (/^(?:https?:)?\/\//i.test(source) || (/^[a-z][a-z\d+.-]*:/i.test(source) && !/^(?:data:image\/|blob:)/i.test(source))) {
    node.removeAttribute('src');
    node.setAttribute('data-rypora-blocked-remote', 'true');
  }
});
