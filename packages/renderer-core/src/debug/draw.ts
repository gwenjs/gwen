import type { DebugCollider2D, DebugRay2D } from "@gwenjs/schema";
import type { RenderView } from "../types.js";

const COLOURS = {
  static: "#0000ff",
  dynamic: "#00ff00",
  kinematic: "#ffff00",
  asleep: "#ff0000",
} satisfies Record<DebugCollider2D["state"], string>;
const SENSOR = "#ff00ff";
const RAY = "#00ffff";
/** Half size of the cross of a hit and length of its normal, in CSS pixels. */
const CROSS = 4;
const NORMAL = 16;
/** Segments of a half circle. */
const HALF = 16;
/** What is nearer the camera plane than this, or behind it, is not drawn. */
const NEAR = 0.01;

/** A point in clip space: x, y, w. */
type Clip = readonly [number, number, number];

/** The outline in the collider frame, as x, y pairs. */
function outline(shape: DebugCollider2D["shape"]): number[] {
  const at: number[] = [];
  const arc = (radius: number, cy: number, from: number, points: number) => {
    for (let i = 0; i < points; i += 1) {
      const angle = from + (i / HALF) * Math.PI;
      at.push(radius * Math.cos(angle), cy + radius * Math.sin(angle));
    }
  };
  if (shape.kind === "box") {
    const { hw, hh } = shape;
    at.push(-hw, -hh, hw, -hh, hw, hh, -hw, hh);
  } else if (shape.kind === "circle") {
    arc(shape.radius, 0, 0, 2 * HALF);
  } else if (shape.kind === "capsule") {
    arc(shape.radius, shape.halfHeight, 0, HALF + 1);
    arc(shape.radius, -shape.halfHeight, Math.PI, HALF + 1);
  } else {
    for (const { x, y } of shape.points) at.push(x, y);
  }
  return at;
}

/** One row of the column-major `m` times (x, y, z, w). */
const row = (m: Float32Array, r: number, x: number, y: number, z: number, w: number): number =>
  (m[r] ?? 0) * x + (m[r + 4] ?? 0) * y + (m[r + 8] ?? 0) * z + (m[r + 12] ?? 0) * w;

/** The world point (x, y) of the plane z = 0 in clip space. With `w` 0, a direction. */
function project({ viewMatrix: v, projectionMatrix: p }: RenderView, x: number, y: number, w = 1) {
  const vx = row(v, 0, x, y, 0, w);
  const vy = row(v, 1, x, y, 0, w);
  const vz = row(v, 2, x, y, 0, w);
  const clip: Clip = [row(p, 0, vx, vy, vz, w), row(p, 1, vx, vy, vz, w), row(p, 3, vx, vy, vz, w)];
  return clip;
}

/** A point of clip space in device pixels. */
const screen = ({ pixelRect: rect }: RenderView, [x, y, w]: Clip): [number, number] => [
  rect.x + ((x / w + 1) * rect.width) / 2,
  rect.y + ((1 - y / w) * rect.height) / 2,
];

/** `point`, or where its edge to `other` meets the near limit when `point` is beyond it. */
function cut(point: Clip, other: Clip): Clip {
  if (point[2] >= NEAR) return point;
  const t = (NEAR - point[2]) / (other[2] - point[2]);
  return [point[0] + (other[0] - point[0]) * t, point[1] + (other[1] - point[1]) * t, NEAR];
}

/** Strokes the outline of one collider, at its pose on the plane z = 0. */
function trace(context: CanvasRenderingContext2D, view: RenderView, one: DebugCollider2D): void {
  const local = outline(one.shape);
  const cos = Math.cos(one.angle);
  const sin = Math.sin(one.angle);
  const points: Clip[] = [];
  for (let i = 0; i < local.length; i += 2) {
    const [lx = 0, ly = 0] = [local[i], local[i + 1]];
    const wx = one.x + cos * lx - sin * ly;
    const wy = one.y + sin * lx + cos * ly;
    points.push(project(view, wx, wy));
  }
  const edges = one.shape.kind === "polyline" ? points.length - 1 : points.length;
  let pen = false;
  context.beginPath();
  for (let i = 0; i < edges; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (a === undefined || b === undefined || (a[2] < NEAR && b[2] < NEAR)) {
      pen = false;
      continue;
    }
    if (!pen) context.moveTo(...screen(view, cut(a, b)));
    context.lineTo(...screen(view, cut(b, a)));
    pen = b[2] >= NEAR;
  }
  context.stroke();
}

/** The cross of a hit and its normal, sized on the screen. A cut point gets neither. */
function mark(
  context: CanvasRenderingContext2D,
  view: RenderView,
  { point, normal }: NonNullable<DebugRay2D["hit"]>,
  ratio: number,
): void {
  const at = project(view, point.x, point.y);
  if (at[2] < NEAR) return;
  const [x, y] = screen(view, at);
  const half = CROSS * ratio;
  context.moveTo(x - half, y);
  context.lineTo(x + half, y);
  context.moveTo(x, y - half);
  context.lineTo(x, y + half);
  // The way the projected point moves along the normal: the derivative of x / w and y / w.
  const along = project(view, normal.x, normal.y, 0);
  const dx = (along[0] * at[2] - at[0] * along[2]) * view.pixelRect.width;
  const dy = (at[1] * along[2] - along[1] * at[2]) * view.pixelRect.height;
  const length = Math.hypot(dx, dy);
  if (length === 0) return;
  const reach = (NORMAL * ratio) / length;
  context.moveTo(x, y);
  context.lineTo(x + dx * reach, y + dy * reach);
}

/** Strokes one ray: its line, then the mark of its hit. */
function traceRay(
  context: CanvasRenderingContext2D,
  view: RenderView,
  { start, end, hit }: DebugRay2D,
  ratio: number,
): void {
  const a = project(view, start.x, start.y);
  const b = project(view, end.x, end.y);
  context.beginPath();
  if (a[2] >= NEAR || b[2] >= NEAR) {
    context.moveTo(...screen(view, cut(a, b)));
    context.lineTo(...screen(view, cut(b, a)));
  }
  if (hit !== undefined) mark(context, view, hit, ratio);
  context.stroke();
}

/** Draws `list` then `rays` in each view, cut at its region, or says that there is no view. */
export function drawColliders(
  context: CanvasRenderingContext2D,
  views: readonly RenderView[],
  list: readonly DebugCollider2D[],
  rays: readonly DebugRay2D[],
  ratio: number,
): void {
  if (views.length === 0) {
    context.font = `${14 * ratio}px sans-serif`;
    context.fillStyle = SENSOR;
    context.fillText("Colliders: no active camera", 8 * ratio, 20 * ratio);
    return;
  }
  for (const view of views) {
    const { x, y, width, height } = view.pixelRect;
    context.save();
    context.beginPath();
    context.rect(x, y, width, height);
    context.clip();
    context.lineWidth = 2 * ratio;
    for (const one of list) {
      context.strokeStyle = one.sensor ? SENSOR : COLOURS[one.state];
      context.setLineDash(one.sensor ? [6 * ratio, 4 * ratio] : []);
      trace(context, view, one);
    }
    context.strokeStyle = RAY;
    context.setLineDash([]);
    for (const ray of rays) traceRay(context, view, ray, ratio);
    context.restore();
  }
}
