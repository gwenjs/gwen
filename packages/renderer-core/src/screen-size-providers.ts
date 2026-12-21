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
 * A `ScreenSizeProvider` backed by `ResizeObserver` on a DOM element.
 * This is the default provider used by `ScreenPlugin` when `ResizeObserver`
 * is available and no custom `sizeProvider` is configured.
 *
 * @param element - The element to observe. Defaults to `document.documentElement`
 *   (the `<html>` element), which equals the viewport for fullscreen games.
 *   For embedded games, pass the specific container element.
 *
 * @example Fullscreen game (zero config — default behaviour)
 * ```ts
 * // ScreenPlugin uses BrowserSizeProvider() automatically.
 * ```
 *
 * @example Embedded game
 * ```ts
 * const container = document.getElementById('game-container')!
 * engine.provide('screenSizeProvider', BrowserSizeProvider(container))
 * ```
 */
export function BrowserSizeProvider(element?: HTMLElement | null): ScreenSizeProvider {
  const target: HTMLElement | null =
    element !== undefined
      ? element
      : typeof document !== "undefined"
        ? document.documentElement
        : null;

  /** `window.devicePixelRatio`, or 1 when it is absent or not positive. */
  const readDpr = (): number => {
    const dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
    return dpr > 0 ? dpr : 1;
  };

  return {
    getSize() {
      if (!target) return { width: 0, height: 0 };
      return { width: target.clientWidth, height: target.clientHeight, dpr: readDpr() };
    },
    subscribe(callback) {
      if (!target || typeof ResizeObserver === "undefined") return () => {};
      const report = (): void => {
        callback(target.clientWidth, target.clientHeight, readDpr());
      };
      const ro = new ResizeObserver(() => {
        report();
      });
      ro.observe(target);
      // The viewport can change without the `<html>` content box changing.
      const followsWindow = typeof document !== "undefined" && target === document.documentElement;
      if (followsWindow) window.addEventListener("resize", report);
      return () => {
        ro.disconnect();
        if (followsWindow) window.removeEventListener("resize", report);
      };
    },
  };
}
