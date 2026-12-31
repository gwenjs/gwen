/** @file The size and the pixels of a canvas: one rule for the renderers that draw pixels. */

import { hasHeight } from "./screen-size-providers.js";

/** Any number above the pixels of a screen: it takes 1px past every size. */
const FAR = 1_000_000;

/**
 * A side of the canvas in the page: `100%` of its element, or `size`, the one that gwen gives, where
 * `100%` is 0, as in a `body` that writes no height.
 *
 * `1px - 100%` tells the two apart. In an element of 1px or more it is 0 or less, so `max` keeps `100%`.
 * In an element of 0 it is 1px, and `FAR` times 1px is more than `size`, so `min` keeps `size`.
 *
 * It is CSS, not a measure in `resize`: an element can take a size after the last `resize` of gwen.
 * A `body` that writes no height is the exception, for the height: see `writeHeight`.
 */
const sideOf = (size: number): string => `max(100%, min(${size}px, (1px - 100%) * ${FAR}))`;

const PIXELS = { box: "device-pixel-content-box" } as const;

/** The size and the pixels of one canvas. See {@link createCanvasBox}. */
export interface CanvasBox {
  /** To call from `resize` of the renderer: writes the CSS of the canvas and its rounded pixels. */
  resize(width: number, height: number, density: number): void;
  /**
   * To call once per picture, just before the first drawing. Gives the canvas the pixels that the
   * browser counted for its box. With no `resize` before, it does nothing.
   */
  beginPicture(): void;
  /** Where a viewport ends on the canvas. `side` is `x + width` of its `pixelRect`. */
  endX(side: number): number;
  /** As {@link endX}, on y: `side` is `y + height`. */
  endY(side: number): number;
  /** Stop for good: nothing observes the canvas, and nothing writes it. */
  stop(): void;
}

/**
 * Size `canvas` in its element, and give it one pixel for each pixel of the screen.
 *
 * At a density like 1.25, the browser puts each side of the box on a pixel: a box of 482.5 pixels
 * takes 482 or 483 of them, by its place in the page. With another number in the canvas, the picture
 * is scaled, so it is blurred. Safari does not tell the count: the canvas then has the rounded size.
 *
 * @param onPixels - Called after each write of `canvas.width` and `canvas.height`. A write clears the
 *   picture, so the same numbers are not written again.
 */
export function createCanvasBox(
  canvas: HTMLCanvasElement,
  onPixels?: (width: number, height: number) => void,
): CanvasBox {
  /** The size that gwen said last, in pixels of the screen, and the density of this screen. */
  let gameWidth = 0;
  let gameHeight = 0;
  let dense = 1;
  /** What the browser counted since the last picture, or 0. */
  let countedWidth = 0;
  let countedHeight = 0;
  /** The box changed: ask the browser to count. */
  let asks = false;
  let stopped = false;
  /** The height that gwen said last, in CSS pixels: none before the first `resize`. */
  let tall: number | undefined;
  /** Follows `body`, the parent of the canvas: it gets or loses its height with no `resize`. */
  let follows: ResizeObserver | undefined;

  // In a `body` that writes no height, `100%` is the height of what it holds, such as a text, and
  // not 0: the canvas takes the height of gwen there.
  const writeHeight = (): void => {
    if (tall === undefined) return;
    const parent = canvas.parentElement;
    canvas.style.height = parent && !hasHeight(parent) ? `${tall}px` : sideOf(tall);
  };

  const counts = "devicePixelContentBoxSize" in (globalThis.ResizeObserverEntry?.prototype ?? {});
  // It answers after the picture of the frame: the next one takes the count. Nothing is drawn here:
  // gwen puts an actor between its two last steps during `engine:render` only, so drawn now, it would
  // be at another place.
  const observer =
    counts && typeof ResizeObserver === "function"
      ? new ResizeObserver(([entry]) => {
          const size = entry?.devicePixelContentBoxSize[0];
          // A side is 0 when the page hides the canvas: that is no count.
          if (!size || size.inlineSize === 0 || size.blockSize === 0) return;
          countedWidth = size.inlineSize;
          countedHeight = size.blockSize;
        })
      : undefined;

  const write = (width: number, height: number): void => {
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    onPixels?.(width, height);
  };

  return {
    resize(width, height, density) {
      if (stopped) return;
      canvas.style.width = sideOf(width);
      tall = height;
      writeHeight();
      dense = density;
      gameWidth = Math.round(width * density);
      gameHeight = Math.round(height * density);
      write(gameWidth, gameHeight);
      // What was counted is for the box before.
      countedWidth = 0;
      // A box that changes, then comes back before the next picture, is not told again otherwise.
      observer?.unobserve(canvas);
      asks = true;
    },
    beginPicture() {
      if (stopped) return;
      // Not in `resize`: gwen can call it in a `ResizeObserver`, and the browser then tells an error
      // of the window.
      if (asks) observer?.observe(canvas, PIXELS);
      asks = false;
      // Not in `resize` either. It reads the tree only: no measure in a picture.
      const parent = canvas.parentElement;
      if (
        !follows &&
        tall !== undefined &&
        parent &&
        parent === canvas.ownerDocument.body &&
        typeof ResizeObserver === "function"
      ) {
        follows = new ResizeObserver(writeHeight);
        follows.observe(parent);
      }
      if (countedWidth === 0) return;
      // gwen gives whole CSS pixels, so the box can be half a CSS pixel away, and each side goes on a
      // pixel of the screen: less than one more, and a half for the rounding. Further, the page
      // stretches a game that has its own size, or a tool imitates another density.
      const most = dense / 2 + 1.5;
      const own =
        Math.abs(countedWidth - gameWidth) < most && Math.abs(countedHeight - gameHeight) < most;
      write(own ? countedWidth : gameWidth, own ? countedHeight : gameHeight);
      countedWidth = 0;
    },
    // gwen gives whole pixels. The canvas can have one more or less than the game.
    endX: (side) => (side === gameWidth ? canvas.width : side),
    endY: (side) => (side === gameHeight ? canvas.height : side),
    stop() {
      stopped = true;
      observer?.disconnect();
      follows?.disconnect();
    },
  };
}
