/**
 * @file writeCameraViews — fill caller-owned RenderView slots from camera state.
 *
 * Non-XR only. XR eye matrices live in `getCameraStores(engine).matrices`.
 * Matrices are column-major Float32Arrays. `@gwenjs/math` Mat4 is not used here.
 */

import type { GwenPluginEngine } from "@gwenjs/schema";
import { cameraHistoryOf, type CameraHistory, type CameraPose } from "./camera-history.js";
import type { CameraState, ViewportContext } from "./camera-types.js";
import type { ScreenService } from "./screen-service.js";
import type { RenderView } from "./types.js";
import { writeViewportRect } from "./write-viewport-rect.js";

/**
 * Fill `out` from cameras, viewports, and screen info.
 * Returns how many active cameras were seen, including slots that were not written.
 * Does not push onto `out` and does not replace matrix or pixelRect objects.
 *
 * A short `out`, or a slot whose matrices are shorter than 16, is still counted
 * and left unchanged. The returned count can therefore include a stale or missing
 * view. Size `out` and both matrices to length 16 before reading the slots.
 */
export function writeCameraViews(
  engine: Pick<GwenPluginEngine, "tryInject" | "frame">,
  out: RenderView[],
): number {
  const viewports = engine.tryInject("viewportManager");
  const cameras = engine.tryInject("cameraManager");
  const screen = engine.tryInject("screenService");
  if (viewports === undefined || cameras === undefined || screen === undefined) return 0;

  const history = cameraHistoryOf(cameras);

  let count = 0;
  for (const viewport of viewports.getAll().values()) {
    const camera = cameras.get(viewport.id);
    if (camera === undefined || !camera.active) continue;
    const slot = out[count];
    if (slot !== undefined && slot.viewMatrix.length >= 16 && slot.projectionMatrix.length >= 16) {
      writeOne(slot, viewport, camera, screen, history, engine);
    }
    count += 1;
  }
  return count;
}

function writeOne(
  slot: RenderView,
  viewport: ViewportContext,
  camera: CameraState,
  screen: ScreenService,
  history: CameraHistory,
  engine: Pick<GwenPluginEngine, "tryInject" | "frame">,
): void {
  const info = screen.getOrCreateInfo(viewport.id);
  const cssW = info.pixels.width;
  const cssH = info.pixels.height;

  slot.viewportId = viewport.id;
  slot.eye = "none";
  writeViewportRect(engine, viewport.id, slot.pixelRect);

  const pose = history.read(viewport.id, engine.frame, camera, cssW, cssH);
  writeViewMatrix(pose, slot.viewMatrix);

  slot.projectionMatrix.fill(0, 0, 16);
  const projection = camera.projection;
  if (projection.type === "perspective") {
    writePerspective(cssW, cssH, projection, slot.projectionMatrix);
    return;
  }
  writeOrtho(cssW, cssH, pose, projection, slot.projectionMatrix);
}

/**
 * @internal Column-major world→view. Euler order is YXZ, matching `quatFromEuler`. `screenToRay`
 * reads the three writers in double precision: what it answers is what is drawn.
 */
export function writeViewMatrix(pose: CameraPose, out: Float32Array | Float64Array): void {
  const [px, py, pz, ex, ey, ez] = pose;
  const cx = Math.cos(ex);
  const sx = Math.sin(ex);
  const cy = Math.cos(ey);
  const sy = Math.sin(ey);
  const cz = Math.cos(ez);
  const sz = Math.sin(ez);

  const r00 = cy * cz + sy * sx * sz;
  const r01 = sy * sx * cz - cy * sz;
  const r02 = sy * cx;
  const r10 = cx * sz;
  const r11 = cx * cz;
  const r12 = 0 - sx; // not -sx: that is -0 at rest
  const r20 = cy * sx * sz - sy * cz;
  const r21 = sy * sz + cy * sx * cz;
  const r22 = cy * cx;

  // The translation is `0 - n`, not `-n`: that is never -0.
  out.fill(0, 0, 16);
  out[0] = r00;
  out[1] = r01;
  out[2] = r02;
  out[4] = r10;
  out[5] = r11;
  out[6] = r12;
  out[8] = r20;
  out[9] = r21;
  out[10] = r22;
  out[12] = 0 - (r00 * px + r10 * py + r20 * pz);
  out[13] = 0 - (r01 * px + r11 * py + r21 * pz);
  out[14] = 0 - (r02 * px + r12 * py + r22 * pz);
  out[15] = 1;
}

/**
 * Column-major perspective. Same terms as `mat4Perspective` (depth range [-1, 1]). This writer and
 * the next take objects and whole numbers: where V8 does not inline them, a lone number that is not
 * whole is boxed on the way in, an allocation a view.
 * @internal
 */
export function writePerspective(
  cssW: number,
  cssH: number,
  projection: Extract<CameraState["projection"], { type: "perspective" }>,
  out: Float32Array | Float64Array,
): void {
  const { fov, near, far } = projection;
  const aspect = cssH !== 0 ? cssW / cssH : 1;
  const f = 1 / Math.tan(fov / 2);
  const nf = 1 / (near - far);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
}

/** @internal Column-major orthographic. Frustum is `pixels / zoom`, centered, matching the bounds provider. World +y maps to screen down. */
export function writeOrtho(
  cssW: number,
  cssH: number,
  pose: CameraPose,
  projection: Extract<CameraState["projection"], { type: "orthographic" }>,
  out: Float32Array | Float64Array,
): void {
  const { near, far } = projection;
  const zoom = pose[6];
  const fn = 1 / (far - near);
  out[0] = 2 / (cssW / zoom);
  out[5] = -2 / (cssH / zoom);
  out[10] = -2 * fn;
  out[14] = -(far + near) * fn;
  out[15] = 1;
}
