/**
 * @file useRaycast() — the 2D ray cast after each physics step.
 */
import { CoreErrorCodes, useEngine, type GwenEngine } from "#gwen/core";
import { GwenError } from "@gwenjs/schema";
import type { Vec2 } from "@gwenjs/math";

import { usePhysics2D } from "../composables";
import type { RaycastOpts, UseRaycastHandle } from "../types/index";
import { afterEachStep } from "./after-step";
import { cast, DEFAULT_METRES, emptyResult, miss, seamOf } from "./cast-ray";

const WORLD_ORIGIN: Vec2 = /* @__PURE__ */ Object.freeze({ x: 0, y: 0 });

/** A ray runs in a frame hook: its error goes to the engine, and the other rays run. */
function report(engine: GwenEngine, error: unknown) {
  engine.errors.emit({
    level: "error",
    code: error instanceof GwenError ? error.code : CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
    message: error instanceof Error ? error.message : String(error),
    source: "@gwenjs/physics2d",
    error,
  });
}

/**
 * Casts a ray after each physics step, so `onUpdate` reads the answer of its own frame. A frame
 * with no step (`dt` 0, a held simulation) casts nothing and keeps the last answer. Sensors are
 * hit too. The `normal` and `point` objects are reused: copy a value you keep. The ray stops with
 * its scope or its physics plugin, at `dispose()` or at the engine stop. `engine.run()` gives no
 * scope.
 * `groups`, `maxDist` and `solid` are read here, once. `origin`, `direction` and `ignore` are read
 * at each cast. A cast that fails is reported on `engine:error`, and the handle reads a miss.
 *
 * @param options - Like `castRay`, with `origin` as a function. It defaults to the world origin.
 * @returns A {@link UseRaycastHandle}.
 * @throws {GwenContextError} Outside an engine context.
 * @throws {GwenPluginNotFoundError} If `physics2dPlugin()` is not registered.
 * @throws {GwenError} `PHYSICS2D:UNKNOWN_LAYER` for a layer name the plugin does not declare.
 *
 * @example
 * ```typescript
 * const ground = useRaycast({
 *   origin: () => at,
 *   direction: { x: 0, y: 1 },
 *   maxDist: 20,
 *   groups: ["ground"],
 *   ignore: self,
 * })
 * onUpdate(() => { if (ground.hit) console.log(ground.distance) })
 * ```
 */
export function useRaycast(options: RaycastOpts): UseRaycastHandle {
  const engine = useEngine("useRaycast");
  const physics = usePhysics2D();
  const seam = seamOf(physics);
  const groups = seam.maskOf(options.groups, "groups");
  const maxDist = options.maxDist ?? DEFAULT_METRES * seam.cfg.pixelsPerMeter;
  const { solid = true } = options;
  const answer = emptyResult();
  let resets = 0;
  const life = afterEachStep(
    engine,
    physics,
    () => {
      const before = resets;
      try {
        const from = options.origin === undefined ? WORLD_ORIGIN : options.origin();
        // `origin` may dispose this ray: nothing is written then.
        if (resets !== before) return;
        cast(seam, from, options.direction, maxDist, groups, options.ignore, solid, answer);
      } catch (error) {
        miss(answer);
        report(engine, error);
      }
    },
    () => {
      resets += 1;
      miss(answer);
    },
  );
  const read = () => {
    life.sync();
    return answer;
  };

  return {
    get hit() {
      return read().hit;
    },
    get entity() {
      return read().entity;
    },
    get colliderId() {
      return read().colliderId;
    },
    get distance() {
      return read().distance;
    },
    get normal() {
      return read().normal;
    },
    get point() {
      return read().point;
    },
    dispose: life.dispose,
  };
}
