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
  if (element !== undefined) return elementSizeProvider(element, false);
  return elementSizeProvider(
    typeof document !== "undefined" ? document.documentElement : null,
    false,
  );
}

/**
 * The client size of `root` without what its layers add to the page. A layer still at the size of
 * the last report can overflow: the page then shows scrollbars, which take a part of the root. A
 * fixed box adds none. The layers are put back before the browser draws.
 */
function sizeWithoutLayers(root: HTMLElement): { width: number; height: number } {
  const layers = root.querySelectorAll<HTMLElement>(":scope > [data-gwen-layer]");
  const positions = Array.from(layers, (layer) => layer.style.position);
  for (const layer of layers) layer.style.position = "fixed";
  const size = { width: root.clientWidth, height: root.clientHeight };
  layers.forEach((layer, index) => {
    layer.style.position = positions[index] ?? "";
  });
  return size;
}

/**
 * The provider of the root of a game. It follows the `resize` of the window too: that event comes
 * before the picture of the frame, a `ResizeObserver` after it. It measures the root without its
 * layers.
 * @internal
 */
export function rootSizeProvider(root: HTMLElement): ScreenSizeProvider {
  return elementSizeProvider(root, true);
}

function elementSizeProvider(target: HTMLElement | null, isRoot: boolean): ScreenSizeProvider {
  const sizeOf = (element: HTMLElement): { width: number; height: number } =>
    isRoot
      ? sizeWithoutLayers(element)
      : { width: element.clientWidth, height: element.clientHeight };

  /** `window.devicePixelRatio`, or 1 when it is absent or not positive. */
  const readDpr = (): number => {
    const dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
    return dpr > 0 ? dpr : 1;
  };

  return {
    getSize() {
      if (!target) return { width: 0, height: 0 };
      return { ...sizeOf(target), dpr: readDpr() };
    },
    subscribe(callback) {
      if (!target || typeof ResizeObserver === "undefined") return () => {};
      const report = (): void => {
        const { width, height } = sizeOf(target);
        callback(width, height, readDpr());
      };
      const ro = new ResizeObserver(() => {
        report();
      });
      ro.observe(target);
      // The viewport can change without the `<html>` content box changing.
      const followsWindow =
        isRoot || (typeof document !== "undefined" && target === document.documentElement);
      if (followsWindow) window.addEventListener("resize", report);
      // A query holds one ratio: at each change it is armed again on the new one.
      let density: MediaQueryList | undefined;
      const onDensity = (): void => {
        followDensity();
        report();
      };
      const followDensity = (): void => {
        density?.removeEventListener("change", onDensity);
        if (typeof matchMedia !== "function") return;
        density = matchMedia(`(resolution: ${readDpr()}dppx)`);
        density.addEventListener("change", onDensity);
      };
      followDensity();
      return () => {
        ro.disconnect();
        if (followsWindow) window.removeEventListener("resize", report);
        density?.removeEventListener("change", onDensity);
      };
    },
  };
}
