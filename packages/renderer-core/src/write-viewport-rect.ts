/**
 * @file writeViewportRect — the pixels of the canvas that one viewport takes.
 *
 * The one rule of a `pixelRect`: each side comes from its own place in the page, rounded once.
 */

import type { GwenPluginEngine } from "@gwenjs/schema";
import { pixelSide, ScreenServiceImpl } from "./screen-service.js";
import type { RenderView } from "./types.js";

/**
 * Write in `out` the rectangle of `viewportId`, in whole device pixels of the canvas: a renderer
 * rounds nothing. It is the `pixelRect` of `writeCameraViews`, for a viewport with a camera or not.
 *
 * With the `screenService` of GWEN, each side comes from its own place in the page, so two
 * viewports that share a side get the same number, and a side at 1 is `Math.round(size * dpr)`,
 * the size of the canvas. With another service, the place comes from the pixels of the viewport,
 * and each number is rounded.
 *
 * An unknown viewport or a missing service gives a rectangle of zeros. It allocates nothing.
 *
 * @example
 * ```ts
 * const rect = { x: 0, y: 0, width: 0, height: 0 } // made once
 *
 * engine.hooks.hook('engine:render', () => {
 *   writeViewportRect(engine, 'minimap', rect)
 * })
 * ```
 */
export function writeViewportRect(
  engine: Pick<GwenPluginEngine, "tryInject">,
  viewportId: string,
  out: RenderView["pixelRect"],
): void {
  const region = engine.tryInject("viewportManager")?.get(viewportId)?.region;
  const screen = engine.tryInject("screenService");
  if (region === undefined || screen === undefined) {
    out.x = out.y = out.width = out.height = 0;
    return;
  }
  const { pixels, dpr } = screen.getOrCreateInfo(viewportId);
  const { x, y, width, height } = region;
  if (screen instanceof ScreenServiceImpl) {
    out.x = pixelSide(x, screen.pageWidth, dpr);
    out.y = pixelSide(y, screen.pageHeight, dpr);
    out.width = pixelSide(x + width, screen.pageWidth, dpr) - out.x;
    out.height = pixelSide(y + height, screen.pageHeight, dpr) - out.y;
    return;
  }
  // `ScreenInfoStore` does not give the size of the page: the place is in viewports of this size.
  out.x = Math.round((width !== 0 ? (x / width) * pixels.width : 0) * dpr);
  out.y = Math.round((height !== 0 ? (y / height) * pixels.height : 0) * dpr);
  out.width = Math.round(pixels.width * dpr);
  out.height = Math.round(pixels.height * dpr);
}
