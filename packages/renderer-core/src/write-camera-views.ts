/**
 * @file writeCameraViews — fill caller-owned RenderView slots from camera state.
 *
 * Non-XR only. XR eye matrices live in `getCameraStores(engine).matrices`.
 * Matrices are column-major Float32Arrays. `@gwenjs/math` Mat4 is not used here.
 */

import type { EngineFrame, GwenPluginEngine } from "@gwenjs/schema";
import { cameraHistoryOf, type CameraHistory } from "./camera-history.js";
import type { CameraState, ViewportContext } from "./camera-types.js";
import type { ScreenService } from "./screen-service.js";
import type { RenderView } from "./types.js";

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
    if (slot !== undefined && canWrite(slot)) {
      writeOne(slot, viewport, camera, screen, history, engine.frame);
    }
    count += 1;
  }
  return count;
}

function canWrite(slot: RenderView): boolean {
  return slot.viewMatrix.length >= 16 && slot.projectionMatrix.length >= 16;
}

function writeOne(
  slot: RenderView,
  viewport: ViewportContext,
  camera: CameraState,
  screen: ScreenService,
  history: CameraHistory,
  frame: EngineFrame,
): void {
  const info = screen.getOrCreateInfo(viewport.id);
  const cssW = info.pixels.width;
  const cssH = info.pixels.height;
  const dpr = info.dpr;
  const region = viewport.region;

  slot.viewportId = viewport.id;
  slot.eye = "none";
  slot.pixelRect.x = (region.width !== 0 ? (region.x / region.width) * cssW : 0) * dpr;
  slot.pixelRect.y = (region.height !== 0 ? (region.y / region.height) * cssH : 0) * dpr;
  slot.pixelRect.width = cssW * dpr;
  slot.pixelRect.height = cssH * dpr;

  writeViewMatrix(history.read(viewport.id, frame, camera), slot.viewMatrix);

  const projection = camera.projection;
  if (projection.type === "perspective") {
    const aspect = cssH !== 0 ? cssW / cssH : 1;
    writePerspective(
      projection.fov,
      aspect,
      projection.near,
      projection.far,
      slot.projectionMatrix,
    );
    return;
  }
  writeOrtho(cssW, cssH, projection.zoom, projection.near, projection.far, slot.projectionMatrix);
}

/** Column-major world→view. Euler order is YXZ, matching `quatFromEuler`. */
function writeViewMatrix(pose: Float64Array, out: Float32Array): void {
  const px = pose[0] ?? 0;
  const py = pose[1] ?? 0;
  const pz = pose[2] ?? 0;
  const ex = pose[3] ?? 0;
  const ey = pose[4] ?? 0;
  const ez = pose[5] ?? 0;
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

  const tx = 0 - (r00 * px + r10 * py + r20 * pz); // 0 - n: never -0
  const ty = 0 - (r01 * px + r11 * py + r21 * pz); // 0 - n: never -0
  const tz = 0 - (r02 * px + r12 * py + r22 * pz); // 0 - n: never -0

  out[0] = r00;
  out[1] = r01;
  out[2] = r02;
  out[3] = 0;
  out[4] = r10;
  out[5] = r11;
  out[6] = r12;
  out[7] = 0;
  out[8] = r20;
  out[9] = r21;
  out[10] = r22;
  out[11] = 0;
  out[12] = tx;
  out[13] = ty;
  out[14] = tz;
  out[15] = 1;
}

/** Column-major perspective. Same terms as `mat4Perspective` (depth range [-1, 1]). */
function writePerspective(
  fovY: number,
  aspect: number,
  near: number,
  far: number,
  out: Float32Array,
): void {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  out.fill(0, 0, 16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
}

/** Column-major orthographic. Frustum is `pixels / zoom`, centered, matching the bounds provider. World +y maps to screen down. */
function writeOrtho(
  cssW: number,
  cssH: number,
  zoom: number,
  near: number,
  far: number,
  out: Float32Array,
): void {
  const halfW = cssW / zoom / 2;
  const halfH = cssH / zoom / 2;
  const left = -halfW;
  const right = halfW;
  const bottom = halfH;
  const top = -halfH;
  const rl = 1 / (right - left);
  const tb = 1 / (top - bottom);
  const fn = 1 / (far - near);
  out.fill(0, 0, 16);
  out[0] = 2 * rl;
  out[5] = 2 * tb;
  out[10] = -2 * fn;
  out[12] = -(right + left) * rl;
  out[13] = -(top + bottom) * tb;
  out[14] = -(far + near) * fn;
  out[15] = 1;
}
