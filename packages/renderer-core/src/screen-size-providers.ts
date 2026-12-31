/**
 * @file ScreenSizeProvider — contract and built-in implementations.
 *
 * `ScreenPlugin` delegates all size-detection logic to a `ScreenSizeProvider`.
 * This allows games to run in Node.js, Electron, or any custom environment
 * without coupling the framework to browser APIs.
 *
 * @example Browser (default — zero config)
 * ```ts
 * // Detected automatically by ScreenPlugin when ResizeObserver is available.
 * ```
 *
 * @example Node.js / server
 * ```ts
 * import { StaticSizeProvider } from '@gwenjs/renderer-core'
 * // In a runtime plugin: the `screenSizeProvider` service
 * engine.provide('screenSizeProvider', StaticSizeProvider({ width: 1920, height: 1080 }))
 * ```
 */

import type { ScreenSizeProvider } from "@gwenjs/schema";

export type { ScreenSizeProvider };

type SizeCallback = Parameters<ScreenSizeProvider["subscribe"]>[0];

/**
 * By callback of `subscribe`: asked once for what takes, in its place, the sizes a `ResizeObserver`
 * reports. By callback, so a provider that hands it on to `BrowserSizeProvider` counts too.
 */
const observedBy = new WeakMap<SizeCallback, () => SizeCallback>();

/**
 * When an element provider subscribes `callback`, `take` is called: what it returns gets the sizes
 * of the observer, to hold while a canvas is mounted. A `resize` of the window and a change of
 * density still reach `callback`.
 * @internal
 */
export function holdObserved(callback: SizeCallback, take: () => SizeCallback): void {
  observedBy.set(callback, take);
}

/**
 * A `ScreenSizeProvider` that never changes — always returns the same dimensions.
 * Use for Node.js game servers or any non-browser environment.
 *
 * @example
 * ```ts
 * // In a runtime plugin: the `screenSizeProvider` service
 * engine.provide('screenSizeProvider', StaticSizeProvider({ width: 1920, height: 1080 }))
 * ```
 */
export function StaticSizeProvider(size: {
  width: number;
  height: number;
  dpr?: number;
}): ScreenSizeProvider {
  return {
    getSize() {
      return size.dpr === undefined
        ? { width: size.width, height: size.height }
        : { width: size.width, height: size.height, dpr: size.dpr };
    },
    subscribe(_callback) {
      return () => {};
    },
  };
}

/**
 * A `ScreenSizeProvider` backed by `ResizeObserver` on a DOM element. It also reports a
 * `devicePixelRatio` that changes alone.
 *
 * @param element - The element to observe. Defaults to `document.documentElement`
 *   (the `<html>` element), which equals the viewport for fullscreen games.
 *   With no `sizeProvider`, `ScreenPlugin` follows the root of the render host instead.
 *
 * @example A game (zero config — default behaviour)
 * ```ts
 * // ScreenPlugin follows the root of the render host: `document.body` or its `container`.
 * ```
 *
 * @example Embedded game
 * ```ts
 * const container = document.getElementById('game-container')!
 * engine.provide('screenSizeProvider', BrowserSizeProvider(container))
 * ```
 */
export function BrowserSizeProvider(element?: HTMLElement | null): ScreenSizeProvider {
  const html = typeof document !== "undefined" ? document.documentElement : null;
  const target = element !== undefined ? element : html;
  if (!target) return StaticSizeProvider({ width: 0, height: 0 });
  // The viewport can change without the `<html>` content box changing.
  return elementSizeProvider(target, target === html);
}

/**
 * `body` writes a height: laid out as if it were empty, it is still taller than its padding.
 * A content alone gives it none.
 */
function writesHeight(body: HTMLElement): boolean {
  const { contain } = body.style;
  body.style.contain = "size";
  const { paddingTop, paddingBottom } = getComputedStyle(body);
  const padding = Math.ceil(parseFloat(paddingTop) + parseFloat(paddingBottom)) || 0;
  const writes = body.clientHeight > padding;
  body.style.contain = contain;
  return writes;
}

/**
 * The height `body` has left in the window, from the top of its padding box: the client height of
 * `<html>` without what stands above and below that box. Rounded down, so a part of a pixel adds no
 * scroll, and never below 0.
 */
function roomOf(body: HTMLElement, html: HTMLElement): number {
  const own = getComputedStyle(body);
  const outer = getComputedStyle(html);
  // The real top in the page: the margin of a first child can put `body` lower than its own does.
  const top = body.getBoundingClientRect().top + window.scrollY;
  const rest = [
    own.borderTopWidth,
    own.borderBottomWidth,
    own.marginBottom,
    outer.paddingBottom,
    outer.borderBottomWidth,
    outer.marginBottom,
  ].reduce((sum, length) => sum + (parseFloat(length) || 0), top);
  return Math.max(0, Math.floor(html.clientHeight - rest));
}

/** Scroll the window back to where a measure found it. */
function scrollBack(left: number, top: number): void {
  if (window.scrollX !== left || window.scrollY !== top) {
    window.scrollTo({ left, top, behavior: "instant" });
  }
}

/**
 * Whether the height of `root` is one its page wrote: only a `body` can have none. The question
 * writes its style for a moment, so the scroll of the window is put back: where `body` clips its
 * content, the page is shorter for that moment.
 * @internal
 */
export function hasHeight(root: HTMLElement): boolean {
  if (root !== root.ownerDocument.body) return true;
  const { scrollX, scrollY } = window;
  const writes = writesHeight(root);
  scrollBack(scrollX, scrollY);
  return writes;
}

/**
 * The client size of `element`, without what its layers add to the page. A layer still at the size
 * of the last report can overflow: the page then shows scrollbars, which take a part of the root. A
 * fixed box adds none. The layers are put back before the browser draws.
 * With `isRoot`, `body` draws the page. While it writes no height, it has the room it has left in the
 * window: the height of `<html>` without the margins and borders of `body`, and without the margins,
 * borders and padding of `<html>`. Its own padding stays. It has the width of `<html>` while its own
 * is 0.
 */
function sizeOf(element: HTMLElement, isRoot?: boolean): { width: number; height: number } {
  // The measure makes the page shorter for a moment: the browser would leave it scrolled less.
  const { scrollX, scrollY } = window;
  const putBack = Array.from(
    element.querySelectorAll<HTMLElement>(":scope>[data-gwen-layer]"),
    ({ style }) => {
      const { position } = style;
      style.position = "fixed";
      return () => (style.position = position);
    },
  );
  const page = isRoot && element === document.body ? document.documentElement : element;
  const width = element.clientWidth || page.clientWidth;
  const height =
    page === element || writesHeight(element) ? element.clientHeight : roomOf(element, page);
  for (const put of putBack) put();
  scrollBack(scrollX, scrollY);
  return { width, height };
}

/**
 * The provider of `target`. It is measured without its layers. With `isRoot`, the root of a game or
 * `<html>`: it follows the `resize` of the window too. That event comes before the picture of the
 * frame, a `ResizeObserver` after it.
 * @internal
 */
export function elementSizeProvider(target: HTMLElement, isRoot?: boolean): ScreenSizeProvider {
  /** `window.devicePixelRatio`, or 1 when it is absent or not positive. */
  const readDpr = (): number => {
    const dpr = globalThis.devicePixelRatio;
    return dpr > 0 ? dpr : 1;
  };

  return {
    getSize() {
      return { ...sizeOf(target, isRoot), dpr: readDpr() };
    },
    subscribe(callback) {
      if (typeof ResizeObserver === "undefined") return () => {};
      const tell = (to: SizeCallback): void => {
        const { width, height } = sizeOf(target, isRoot);
        to(width, height, readDpr());
      };
      const report = (): void => tell(callback);
      // The observer comes after the drawing of the frame, the two other events before it.
      const observed = observedBy.get(callback)?.() ?? callback;
      const ro = new ResizeObserver(() => tell(observed));
      ro.observe(target);
      if (isRoot) window.addEventListener("resize", report);
      // A query holds one ratio: at each change it is armed again on the new one.
      let density: MediaQueryList | undefined;
      const followDensity = (): void => {
        const left = density;
        density = globalThis.matchMedia?.(`(resolution: ${readDpr()}dppx)`);
        density?.addEventListener("change", followDensity, { once: true });
        if (left) report();
      };
      followDensity();
      return () => {
        ro.disconnect();
        if (isRoot) window.removeEventListener("resize", report);
        density?.removeEventListener("change", followDensity);
      };
    },
  };
}
