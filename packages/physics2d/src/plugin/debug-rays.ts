/**
 * Dev only: the `rays()` of `physics2d:debug`. Every use sits under `__GWEN_DEV__`. A ray is listed
 * from a cast that answered until that query throws, sleeps with its scene, is released or ends.
 */
import { getCurrentScope, uncheckedAt } from "@gwenjs/kit";
import type { DebugRay2D } from "@gwenjs/schema";
import type { RaycastResult } from "../types/index";
import type { P2State } from "./plugin-context";

/** The numbers of one ray: the cast writes x, y, dx, dy and maxDist, its answer the rest. */
const HIT = 5;
const SIZE = 10;

/** The listed rays of one plugin instance on one engine. A read of one calls no user code. */
const worlds = new WeakMap<P2State, Set<Float64Array>>();

/** The note of one ray, made with it: `at` takes its casts without an allocation. */
export function debugRay(st: P2State) {
  const scope = getCurrentScope();
  const at = new Float64Array(SIZE);
  let unwatch: (() => void) | undefined;
  const forget = (): void => {
    worlds.get(st)?.delete(at);
    unwatch?.();
    unwatch = undefined;
  };
  return {
    [Symbol.toStringTag]: "physics2d-debug-rays",
    at,
    forget,
    /** Lists the ray with the answer of the cast that wrote `at`. */
    note({ hit, point, normal }: RaycastResult): void {
      at[HIT] = hit ? 1 : 0;
      at[6] = point.x;
      at[7] = point.y;
      at[8] = normal.x;
      at[9] = normal.y;
      let listed = worlds.get(st);
      if (listed === undefined) worlds.set(st, (listed = new Set()));
      if (listed.has(at)) return;
      listed.add(at);
      // A scene that sleeps resets no query: the ray is listed again at the cast after its wake.
      unwatch = scope?.onStateChange((state) => {
        if (state === "asleep") forget();
      });
    },
  };
}

function ray(at: Float64Array): DebugRay2D {
  const value = (index: number) => uncheckedAt(at, index);
  const start = { x: value(0), y: value(1) };
  if (value(HIT) === 1) {
    const point = { x: value(6), y: value(7) };
    const normal = { x: value(8), y: value(9) };
    return { start, end: { ...point }, hit: { point, normal } };
  }
  const [dx, dy, maxDist] = [value(2), value(3), value(4)];
  const length = Math.hypot(dx, dy);
  const end = { x: start.x + (dx / length) * maxDist, y: start.y + (dy / length) * maxDist };
  return { start, end };
}

export function listRays(st: P2State): DebugRay2D[] {
  // Torn down: a query that has not ended yet belongs to no world.
  if (st.currentEngine === null) return [];
  return Array.from(worlds.get(st) ?? [], ray);
}
