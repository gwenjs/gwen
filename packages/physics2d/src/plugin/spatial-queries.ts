import type { EntityId } from "@gwenjs/schema";
import { EVERY_BIT, type WorldGroups } from "@gwenjs/physics-core";
import type { FindPathOptions, QueryFilterOpts } from "../types/index";
import { resolveOwner } from "./entity-owner";
import type { P2State } from "./plugin-context";
import { callPhysicsExport } from "./wasm-errors";
import type { Physics2DSurface, Physics2DWasmBridge } from "./wasm-surface";

type BridgeGetter = () => Physics2DWasmBridge;

export function queryRadius(
  st: P2State,
  live: BridgeGetter,
  layers: WorldGroups,
  x: number,
  y: number,
  radius: number,
  opts?: QueryFilterOpts,
): EntityId[] {
  const pb = live();
  return Array.from(
    callPhysicsExport(st, "physics_query_radius", () =>
      // Mask and call in one: a refused query takes no bit of the world.
      layers.whole(() =>
        pb.physics_query_radius(x, y, radius, EVERY_BIT, layers.queryBits(opts?.groups, 0)),
      ),
    ),
  ).flatMap((s) => {
    const id = resolveOwner(st, s);
    return id !== undefined ? [id] : [];
  });
}

export function queryRect(
  st: P2State,
  live: BridgeGetter,
  layers: WorldGroups,
  x: number,
  y: number,
  hw: number,
  hh: number,
  opts?: QueryFilterOpts,
): EntityId[] {
  const pb = live();
  return Array.from(
    callPhysicsExport(st, "physics_query_rect", () =>
      layers.whole(() =>
        pb.physics_query_rect(x, y, hw, hh, EVERY_BIT, layers.queryBits(opts?.groups, 0)),
      ),
    ),
  ).flatMap((s) => {
    const id = resolveOwner(st, s);
    return id !== undefined ? [id] : [];
  });
}

export function pointQuery(
  st: P2State,
  live: BridgeGetter,
  layers: WorldGroups,
  x: number,
  y: number,
  opts?: QueryFilterOpts,
): EntityId[] {
  const pb = live();
  return Array.from(
    callPhysicsExport(st, "physics_point_query", () =>
      layers.whole(() =>
        pb.physics_point_query(x, y, EVERY_BIT, layers.queryBits(opts?.groups, 0)),
      ),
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
