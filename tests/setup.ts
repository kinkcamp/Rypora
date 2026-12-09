import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/svelte';
import { afterEach, vi } from 'vitest';

afterEach(() => cleanup());

// jsdom only exposes rAF in visual mode; the reader pumps chunks across frames.
if (typeof globalThis.requestAnimationFrame !== 'function') {
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 0) as unknown as number) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((handle: number) => clearTimeout(handle)) as typeof cancelAnimationFrame;
}

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn()
  }))
});

// CodeMirror measures rendered text and observes element size; jsdom implements
// neither, so provide inert stand-ins for the component tests.
if (typeof Range !== 'undefined' && !(Range.prototype as unknown as { getClientRects?: unknown }).getClientRects) {
  const emptyRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  const emptyRect = () => ({
    x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0,
    toJSON: () => ({})
  }) as DOMRect;
  (Range.prototype as unknown as { getClientRects: () => DOMRectList }).getClientRects = emptyRects;
  (Range.prototype as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = emptyRect;
  if (typeof Element !== 'undefined' && !Element.prototype.getClientRects.length) {
    (Element.prototype as unknown as { getClientRects: () => DOMRectList }).getClientRects = emptyRects;
  }
}

if (typeof globalThis.ResizeObserver !== 'function') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
