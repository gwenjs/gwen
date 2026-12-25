/** @file The handle and the error report of the 2D queries cast after each physics step. */
import { CoreErrorCodes, type GwenEngine } from "#gwen/core";
import { GwenError } from "@gwenjs/schema";
import type { Vec2 } from "@gwenjs/math";

import type { Physics2DAPI, RaycastHandle, RaycastResult } from "../types/index";
import { afterEachStep } from "./after-step";
import { emptyResult, miss } from "./cast-ray";

/** The `origin` of a query that gives none. */
export const WORLD_ORIGIN: Vec2 = /* @__PURE__ */ Object.freeze({ x: 0, y: 0 });

/** A query runs in a frame hook: its error goes to the engine, and the other queries run. */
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
 * The handle of a query cast after each physics step. `run` writes the answer of the step in
 * `answer`; when it throws, the answer is a miss. `resets()` changes when the answer is reset: a
 * callback of `run` may dispose the query, and `run` writes nothing then. A dev build calls
 * `forget` when the answer is reset or `run` throws.
 */
export function queryHandle(
  engine: GwenEngine,
  physics: Physics2DAPI,
  run: (answer: RaycastResult, resets: () => number) => void,
  forget?: () => void,
): RaycastHandle & { dispose(): void } {
  const answer = emptyResult();
  let count = 0;
  const resets = () => count;
  const life = afterEachStep(
    engine,
    physics,
    () => {
      try {
        run(answer, resets);
      } catch (error) {
        miss(answer);
        if (__GWEN_DEV__) forget?.();
        report(engine, error);
      }
    },
    () => {
      count += 1;
      miss(answer);
      if (__GWEN_DEV__) forget?.();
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
