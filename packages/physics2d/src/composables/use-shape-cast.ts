/** @file useShapeCast() — the 2D shape cast after each physics step. */
import { useEngine } from "#gwen/core";

import { usePhysics2D } from "../composables";
import type { ShapeCastOpts, UseShapeCastHandle } from "../types/index";
import { cast, seamOf } from "./cast-ray";
import { writeShape } from "./cast-shape";
import { queryHandle, WORLD_ORIGIN } from "./query-handle";

/**
 * Sweeps a shape after each physics step, so `onUpdate` reads the answer of its own frame. The
 * sweep stops with its scope or its physics plugin, at `dispose()` or at the engine stop.
 * `groups` and `maxDist` are read here, once; `shape`, `angle`, `origin`, `direction` and
 * `ignore` at each cast.
 *
 * @param options - Like `castShape`, with `origin` and `angle` as functions (default: the world
 *   origin and 0).
 * @throws {GwenContextError} Outside an engine context.
 * @throws {GwenPluginNotFoundError} If `physics2dPlugin()` is not registered.
 * @throws {GwenError} `PHYSICS2D:UNKNOWN_LAYER` for a layer name the plugin does not declare.
 *
 * @example
 * ```typescript
 * const shape = { type: "capsule", radius: 8, height: 32 } as const
 * const step = useShapeCast({ shape, origin: () => at, direction: { x: 1, y: 0 }, maxDist: 8 })
 * onUpdate(() => { if (step.hit) console.log(step.distance) })
 * ```
 */
export function useShapeCast(options: ShapeCastOpts): UseShapeCastHandle {
  const engine = useEngine("useShapeCast");
  const physics = usePhysics2D();
  const seam = seamOf(physics);
  const groups = seam.maskOf(options.groups, "groups");
  const reach = { maxDist: options.maxDist };
  return queryHandle(engine, physics, (answer, resets) => {
    const before = resets();
    const from = options.origin === undefined ? WORLD_ORIGIN : options.origin();
    const angle = options.angle === undefined ? 0 : options.angle();
    // `origin` and `angle` may dispose this sweep: nothing is written then.
    if (resets() !== before) return;
    const { direction, ignore } = options;
    // The shape after every callback: one of them may cast another shape, in the same array.
    const shape = writeShape(options);
    shape[3] = angle;
    cast(seam, from, direction, reach, groups, ignore, true, answer, shape);
  });
}
