/** @file The life of a query that runs after each physics step. */
import { createEngineLocal, type GwenEngine } from "#gwen/core";
import { getCurrentScope } from "@gwenjs/kit";

import type { Physics2DAPI } from "../types/index";

/** `physics` is the service the query was made with: once unused, its world is gone. */
type Query = { readonly physics: Physics2DAPI; readonly run: () => void; readonly end: () => void };

/** One per engine: its queries, its hook handler and the frame of the last physics step. */
interface Walk {
  readonly queries: Set<Query>;
  steppedFrame: number;
  unhook: (() => void) | undefined;
}

const walks = /* @__PURE__ */ createEngineLocal<Walk>(
  () => ({ queries: new Set(), steppedFrame: -1, unhook: undefined }),
  (walk) => {
    for (const query of walk.queries) query.end();
  },
);

/**
 * Calls `run` after each physics step, before every `onUpdate`, while the caller's scope is active.
 * `reset` runs at a release or an end of that scope, at `dispose()`, at the engine stop and once
 * `physics` is unused. `run` reports its errors. `sync`, before a read, runs a paused query.
 */
export function afterEachStep(
  engine: GwenEngine,
  physics: Physics2DAPI,
  run: () => void,
  reset: () => void,
): { sync(): void; dispose(): void } {
  const walk = walks.get(engine);
  const scope = getCurrentScope();
  // A query born after the step of this frame waits for the next one.
  let ranAt = walk.steppedFrame;
  const query: Query = {
    physics,
    run: () => {
      if (scope !== null && scope.state !== "active") return;
      ranAt = walk.steppedFrame;
      run();
    },
    end: () => {
      if (!walk.queries.delete(query)) return;
      unwatch?.();
      if (walk.queries.size === 0) {
        walk.unhook?.();
        walk.unhook = undefined;
      }
      reset();
    },
  };
  // With the old queries goes the old handler: the next one hooks after the new physics step.
  for (const old of walk.queries) if (old.physics !== physics) old.end();
  walk.queries.add(query);
  // Hooked after the physics step, and on the engine: it outlives the plugin of the first query.
  walk.unhook ??= engine.hooks.hook("engine:before-update", (dt) => {
    const stepped = dt > 0;
    if (stepped) walk.steppedFrame = engine.frameCount;
    const current = engine.tryInject("physics2d");
    for (const each of walk.queries) {
      if (each.physics !== current) each.end();
      else if (stepped) each.run();
    }
  });
  // A release ends a life: the next one never reads its answer.
  const unwatch = scope?.onStateChange((state) => {
    if (state !== "dormant") return;
    ranAt = -1;
    reset();
  });
  scope?.onCleanup(query.end);
  return {
    sync: () => {
      const skipped = walk.steppedFrame === engine.frameCount && ranAt !== walk.steppedFrame;
      if (skipped && walk.queries.has(query)) query.run();
    },
    dispose: query.end,
  };
}
