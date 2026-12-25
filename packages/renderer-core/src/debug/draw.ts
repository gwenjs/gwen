import type { DebugCollider2D } from "@gwenjs/schema";
import type { RenderView } from "../types.js";

const COLOURS = {
  static: "#0000ff",
  dynamic: "#00ff00",
  kinematic: "#ffff00",
  asleep: "#ff0000",
} satisfies Record<DebugCollider2D["state"], string>;
const SENSOR = "#ff00ff";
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

/** One row of the column-major `m` times (x, y, z, 1). */
const row = (m: Float32Array, r: number, x: number, y: number, z: number): number =>
  (m[r] ?? 0) * x + (m[r + 4] ?? 0) * y + (m[r + 8] ?? 0) * z + (m[r + 12] ?? 0);

/** `point`, or where its edge to `other` meets the near limit when `point` is beyond it. */
function cut(point: Clip, other: Clip): Clip {
  if (point[2] >= NEAR) return point;
  const t = (NEAR - point[2]) / (other[2] - point[2]);
  return [point[0] + (other[0] - point[0]) * t, point[1] + (other[1] - point[1]) * t, NEAR];
}

/** Strokes the outline of one collider, at its pose on the plane z = 0. */
function trace(context: CanvasRenderingContext2D, view: RenderView, one: DebugCollider2D): void {
  const { viewMatrix: v, projectionMatrix: p, pixelRect: rect } = view;
  const local = outline(one.shape);
  const cos = Math.cos(one.angle);
  const sin = Math.sin(one.angle);
  const points: Clip[] = [];
  for (let i = 0; i < local.length; i += 2) {
    const [lx = 0, ly = 0] = [local[i], local[i + 1]];
    const wx = one.x + cos * lx - sin * ly;
    const wy = one.y + sin * lx + cos * ly;
    const x = row(v, 0, wx, wy, 0);
    const y = row(v, 1, wx, wy, 0);
    const z = row(v, 2, wx, wy, 0);
    points.push([row(p, 0, x, y, z), row(p, 1, x, y, z), row(p, 3, x, y, z)]);
  }
  const screen = ([x, y, w]: Clip): [number, number] => [
    rect.x + ((x / w + 1) * rect.width) / 2,
    rect.y + ((1 - y / w) * rect.height) / 2,
  ];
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
    if (!pen) context.moveTo(...screen(cut(a, b)));
    context.lineTo(...screen(cut(b, a)));
    pen = b[2] >= NEAR;
  }
  context.stroke();
}

/** Draws `list` in each view, cut at its region, or says that there is no view. */
export function drawColliders(
  context: CanvasRenderingContext2D,
  views: readonly RenderView[],
  list: readonly DebugCollider2D[],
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
    context.restore();
  }
}
