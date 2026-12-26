import type { EntityId } from "@gwenjs/schema";
import type { GroupSelector } from "@gwenjs/physics-core";
import type { FindPathOptions, QueryFilterOpts } from "../types/index";
import { resolveOwner } from "./entity-owner";
import type { P2State } from "./plugin-context";
import { callPhysicsExport } from "./wasm-errors";
import type { Physics2DSurface, Physics2DWasmBridge } from "./wasm-surface";

type BridgeGetter = () => Physics2DWasmBridge;
type MaskOf = (sel: GroupSelector | undefined, role: string) => number;

/** The filter of a point query: `groups` when given, `mask` otherwise. */
function filterOf(maskOf: MaskOf, opts: QueryFilterOpts | undefined): number {
  const groups = opts?.groups;
  return groups === undefined ? maskOf(opts?.mask, "mask") : maskOf(groups, "groups");
}

export function queryRadius(
  st: P2State,
  live: BridgeGetter,
  maskOf: MaskOf,
  x: number,
  y: number,
  radius: number,
  opts?: QueryFilterOpts,
): EntityId[] {
  const pb = live();
  const membership = maskOf(opts?.layer, "layer");
  const filter = filterOf(maskOf, opts);
  return Array.from(
    callPhysicsExport(st, "physics_query_radius", () =>
      pb.physics_query_radius(x, y, radius, membership, filter),
    ),
  ).flatMap((s) => {
    const id = resolveOwner(st, s);
    return id !== undefined ? [id] : [];
  });
}

export function queryRect(
  st: P2State,
  live: BridgeGetter,
  maskOf: MaskOf,
  x: number,
  y: number,
  hw: number,
  hh: number,
  opts?: QueryFilterOpts,
): EntityId[] {
  const pb = live();
  const membership = maskOf(opts?.layer, "layer");
  const filter = filterOf(maskOf, opts);
  return Array.from(
    callPhysicsExport(st, "physics_query_rect", () =>
      pb.physics_query_rect(x, y, hw, hh, membership, filter),
    ),
  ).flatMap((s) => {
    const id = resolveOwner(st, s);
    return id !== undefined ? [id] : [];
  });
}

export function pointQuery(
  st: P2State,
  live: BridgeGetter,
  maskOf: MaskOf,
  x: number,
  y: number,
  opts?: QueryFilterOpts,
): EntityId[] {
  const pb = live();
  const membership = maskOf(opts?.layer, "layer");
  const filter = filterOf(maskOf, opts);
  return Array.from(
    callPhysicsExport(st, "physics_point_query", () =>
      pb.physics_point_query(x, y, membership, filter),
    ),
  ).flatMap((s) => {
    const id = resolveOwner(st, s);
    return id !== undefined ? [id] : [];
  });
}

export function findPath(
  st: P2State,
  live: BridgeGetter,
  coreSlot: { readonly surface: Physics2DSurface },
  pixelsPerMeter: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  opts?: FindPathOptions,
): Array<{ x: number; y: number }> {
  const pb = live();
  const cellSize = opts?.cellSize ?? pixelsPerMeter;
  const count = callPhysicsExport(st, "path_find_2d", () =>
    pb.path_find_2d(from.x, from.y, to.x, to.y, cellSize),
  );
  const ptr = pb.path_get_result_ptr();
  const memory = coreSlot.surface.memory;
  if (memory === null) return [];
  const view = new Float32Array(memory.buffer, ptr, count * 2);
  const path: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < count; i++) {
    path.push({ x: view[i * 2] ?? 0, y: view[i * 2 + 1] ?? 0 });
  }
  return path;
}
