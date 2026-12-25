/**
 * @file The life of a query that runs after each physics step.
 */
import { createEngineLocal, type GwenEngine } from "#gwen/core";
import { getCurrentScope } from "@gwenjs/kit";
import type { GwenPluginEngine } from "@gwenjs/schema";

type Query = { readonly run: () => void; readonly end: () => void };

/** The queries of one engine, walked by one hook handler. */
interface Walk {
  /** The bus of the engine itself: a hook taken in a plugin setup would leave with that plugin. */
  readonly hooks: GwenPluginEngine["hooks"];
  readonly queries: Set<Query>;
  /** The frame of the last physics step. */
  steppedFrame: number;
  unhook: (() => void) | undefined;
}

const walks = /* @__PURE__ */ createEngineLocal<Walk>(
  ({ hooks }) => ({ hooks, queries: new Set(), steppedFrame: -1, unhook: undefined }),
  (walk) => {
    for (const query of walk.queries) query.end();
  },
);

/**
 * Calls `run` after each physics step, before every `onUpdate`, while the caller's scope is active.
 * `reset` runs when that scope is released or ends, at `dispose()` and at the engine stop. `run`
 * reports its own errors. `sync`, before a read, runs a query that was paused at this frame's step.
 */
export function afterEachStep(
  engine: GwenEngine,
  run: () => void,
  reset: () => void,
): { sync(): void; dispose(): void } {
  const walk = walks.get(engine);
  const scope = getCurrentScope();
  // A query born after the step of this frame waits for the next one.
  let ranAt = walk.steppedFrame;
  const query: Query = {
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
  walk.queries.add(query);
  // The physics plugin hooked its step at install, so this handler runs after it.
  walk.unhook ??= walk.hooks.hook("engine:before-update", (dt) => {
    if (!(dt > 0)) return;
    walk.steppedFrame = engine.frameCount;
    for (const each of walk.queries) each.run();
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
