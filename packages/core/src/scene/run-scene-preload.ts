/**
 * @file Run one scene preload and publish its aggregate progress.
 */

import type { GwenSceneName, SceneStackEntry, ScenePreloadEvent } from "@gwenjs/schema";
import { reportRejectedHook } from "../hooks/report-rejected-hook.js";
import { GwenScenePreloadError, type ScenePreloadVerb } from "./scene-preload-error.js";
import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "../engine/types/engine.js";

type EngineParts = GwenEngineHooksFacet & GwenEngineStatsFacet;

/**
 * Run every `scene:preload` handler for `to` and publish aggregate progress.
 *
 * Handlers start together and are awaited together.
 * The published value is the aggregate whenever it rises and stays below `1`.
 * `1` is published once every handler has resolved (never on failure).
 * Each task's `loaded` is clamped into `[0, total]`.
 * A report with a non-finite `loaded` or `total`, or with `total <= 0`, is ignored.
 * Reports after the preload has settled are ignored.
 * `1` is published only on success.
 * The first rejection rejects with {@link GwenScenePreloadError} and publishes no `1`.
 * That error is not emitted on `engine.errors`.
 * A listener that throws on `scene:preload:progress` is reported and does not abort the preload.
 *
 * @param engine - Engine whose hooks receive the preload.
 * @param kind - What `to` will be once it is in: the base scene, or an overlay of this kind.
 * @param from - Scene being left, or `null` when the first scene is activated.
 * @param to - Scene being preloaded.
 * @param verb - Navigator verb that asked for the move; required with a scene being left, and the error names it; the first scene has none.
 */
export async function runScenePreload(
  engine: EngineParts,
  kind: SceneStackEntry["kind"],
  ...target:
    | [from: null, to: GwenSceneName]
    | [from: GwenSceneName, to: GwenSceneName, verb: ScenePreloadVerb]
): Promise<void> {
  const [from, to, verb] = target;
  const tasks = new Map<string, { loaded: number; total: number }>();
  let settled = false;
  let last = 0;

  const publish = (progress: number): void => {
    reportRejectedHook(
      engine,
      `scene:${to}`,
      "scene:preload:progress",
      engine.hooks.callHook("scene:preload:progress", { from, to, progress }),
    );
  };

  const event: ScenePreloadEvent = {
    from,
    to,
    kind,
    progress(task, loaded, total) {
      if (settled || !Number.isFinite(total) || total <= 0 || !Number.isFinite(loaded)) return;
      tasks.set(task, { loaded: Math.min(Math.max(loaded, 0), total), total });
      let loadedSum = 0;
      let totalSum = 0;
      for (const entry of tasks.values()) {
        loadedSum += entry.loaded;
        totalSum += entry.total;
      }
      const aggregate = loadedSum / totalSum;
      if (aggregate > last && aggregate < 1) {
        last = aggregate;
        publish(aggregate);
      }
    },
  };

  publish(0);
  try {
    await engine.hooks.callHookParallel("scene:preload", event);
  } catch (cause) {
    settled = true;
    throw new GwenScenePreloadError(
      from === null ? { scene: to, from, cause } : { scene: to, from, verb, cause },
    );
  }
  settled = true;
  publish(1);
}
