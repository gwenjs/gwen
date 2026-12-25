/** @file useRaycast() — the 2D ray cast after each physics step. */
import { useEngine } from "#gwen/core";

import { usePhysics2D } from "../composables";
import { debugRay } from "../plugin/debug-rays";
import type { RaycastOpts, UseRaycastHandle } from "../types/index";
import { cast, seamOf } from "./cast-ray";
import { queryHandle, WORLD_ORIGIN } from "./query-handle";

/**
 * Casts a ray after each physics step, so `onUpdate` reads the answer of its own frame. The ray
 * stops with its scope or its physics plugin, at `dispose()` or at the engine stop.
 * `groups`, `maxDist` and `solid` are read here, once; `origin`, `direction`, `ignore` at each cast.
 *
 * @param options - Like `castRay`, with `origin` as a function (default: the world origin).
 * @throws {GwenContextError} Outside an engine context.
 * @throws {GwenPluginNotFoundError} If `physics2dPlugin()` is not registered.
 * @throws {GwenError} `PHYSICS2D:UNKNOWN_LAYER` for a layer name the plugin does not declare.
 *
 * @example
 * ```typescript
 * const ground = useRaycast({ origin: () => at, direction: { x: 0, y: 1 }, maxDist: 20 })
 * onUpdate(() => { if (ground.hit) console.log(ground.distance) })
 * ```
 */
export function useRaycast(options: RaycastOpts): UseRaycastHandle {
  const engine = useEngine("useRaycast");
  const physics = usePhysics2D();
  const seam = seamOf(physics);
  const groups = seam.maskOf(options.groups, "groups");
  const reach = { maxDist: options.maxDist };
  const { solid = true } = options;
  const debug = __GWEN_DEV__ ? debugRay(seam.st) : undefined;
  return queryHandle(
    engine,
    physics,
    (answer, resets) => {
      const before = resets();
      const from = options.origin === undefined ? WORLD_ORIGIN : options.origin();
      // `origin` may dispose this ray: nothing is written then.
      if (resets() !== before) return;
      const { direction, ignore } = options;
      cast(seam, from, direction, reach, groups, ignore, solid, answer, undefined, debug?.at);
      if (__GWEN_DEV__) debug?.note(answer);
    },
    debug?.forget,
  );
}
