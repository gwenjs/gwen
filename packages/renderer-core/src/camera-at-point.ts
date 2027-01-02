/**
 * @file The camera that answers a point of the game, and the rectangle of its viewport.
 */

import type {
  CameraState,
  GwenPluginEngine,
  ViewportContext,
  ViewportRegion,
} from "@gwenjs/schema";
import { CameraManagerImpl } from "./camera-manager.js";
import { UnavailableCameraError } from "./errors.js";
import { placeRect, ScreenServiceImpl, type ScreenService } from "./screen-service.js";
import type { RenderView } from "./types.js";
import { writeViewportRect } from "./write-viewport-rect.js";

/** A point of the game is in CSS pixels. */
const CSS_DENSITY = { dpr: 1 };

/** Write in `out` the CSS pixels the viewport `id` takes in the game. */
function writeCssRect(
  engine: Pick<GwenPluginEngine, "tryInject">,
  screen: ScreenService,
  id: string,
  region: ViewportRegion,
  out: RenderView["pixelRect"],
): void {
  if (screen instanceof ScreenServiceImpl) {
    placeRect(out, region, screen, CSS_DENSITY);
    return;
  }
  // Another service gives no page size: the device pixels of its own rule, brought back to CSS.
  writeViewportRect(engine, id, out);
  const { dpr } = screen.getOrCreateInfo(id);
  out.x /= dpr;
  out.y /= dpr;
  out.width /= dpr;
  out.height /= dpr;
}

/**
 * @internal The active camera that answers the point `x`, `y` of the game, with the rectangle of
 * its viewport written in `rect`. With `viewportId`, the camera of that viewport. Else the camera
 * of the viewport drawn last among those that hold the point, or, when none does, the camera of
 * the highest priority. A viewport holds its left and top sides, not its right and bottom ones.
 * A viewport that is not registered has no camera.
 *
 * @throws {UnavailableCameraError} No registered viewport asked for has an active camera.
 */
export function cameraAtPoint(
  engine: Pick<GwenPluginEngine, "tryInject">,
  x: number,
  y: number,
  viewportId: string | undefined,
  rect: RenderView["pixelRect"],
): CameraState {
  const viewports = engine.tryInject("viewportManager");
  const cameras = engine.tryInject("cameraManager");
  const screen = engine.tryInject("screenService");
  if (viewports !== undefined && cameras !== undefined && screen !== undefined) {
    // Asked once a call, between two frames too: a camera made or gone since the last pass counts.
    const states = cameras instanceof CameraManagerImpl ? cameras.give() : cameras.getAll();
    let under: ViewportContext | undefined;
    let highest: ViewportContext | undefined;
    let priority = 0;
    // In the order `writeCameraViews` draws them: the last one that holds the point is on top.
    for (const viewport of viewports.getAll().values()) {
      const { id, region } = viewport;
      if (viewportId !== undefined && id !== viewportId) continue;
      const camera = states.get(id);
      if (camera === undefined || !camera.active) continue;
      if (highest === undefined || camera.priority > priority) {
        highest = viewport;
        priority = camera.priority;
      }
      writeCssRect(engine, screen, id, region, rect);
      if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) {
        under = viewport;
      }
    }
    const answer = under ?? highest;
    const camera = answer && states.get(answer.id);
    if (answer !== undefined && camera !== undefined) {
      writeCssRect(engine, screen, answer.id, answer.region, rect);
      return camera;
    }
  }
  throw new UnavailableCameraError(viewportId);
}
