/** The four scene hooks that only notify (ADR 0013): the runtime calls them and never waits. */
import type { GwenSceneName, SceneStackEntry } from "@gwenjs/schema";
import { popEngine, pushEngine } from "../../engine/engine-local.js";
import type { requireEngine } from "../../engine/context";
import type { GwenRuntimeHooks } from "../../engine/runtime-hooks";
import { isThenable } from "../../context/error-isolation.js";
import { emitHookFailure } from "../../hooks/report-rejected-hook.js";

type NotifyEngine = ReturnType<typeof requireEngine>;

/** The hooks the scene runtime tells and does not await. The gates are not here. */
type NotifyHook = "scene:enter" | "scene:leave" | "scene:stack" | "scene:error";

/**
 * Tell the listeners of `name`, each one called at once, in order, with `engine` as current. A
 * listener that throws or rejects goes to the error bus (`context.hook === name`, `source` the
 * scene) and does not stop the next one. Never throws and never waits: a listener that never
 * settles holds nothing.
 */
function notify<K extends NotifyHook>(
  engine: NotifyEngine,
  source: string,
  name: K,
  ...args: Parameters<GwenRuntimeHooks[K]>
): void {
  engine.hooks.callHookWith(
    (listeners, listenerArgs) => {
      for (const listener of listeners) {
        const previous = pushEngine(engine);
        try {
          const result: unknown = listener(...listenerArgs);
          if (isThenable(result)) {
            Promise.resolve(result).catch((error: unknown) => {
              emitHookFailure(engine, source, name, error);
            });
          }
        } catch (error) {
          emitHookFailure(engine, source, name, error);
        } finally {
          popEngine(engine, previous);
        }
      }
    },
    name,
    args,
  );
}

/** `scene:enter`: `name` is in, with its `params`. */
export function notifyEnter(
  engine: NotifyEngine,
  name: GwenSceneName,
  params: Record<string, unknown> | undefined,
): void {
  notify(engine, `scene:${name}`, "scene:enter", name, params);
}

/** `scene:leave`: `name` is out. */
export function notifyLeave(engine: NotifyEngine, name: GwenSceneName): void {
  notify(engine, `scene:${name}`, "scene:leave", name);
}

/** `scene:stack`: the live scenes are now `stack`, with their `entries`. `source` names who tells it. */
export function notifyStack(
  engine: NotifyEngine,
  stack: readonly GwenSceneName[],
  entries: readonly SceneStackEntry[],
  source = "scene:stack",
): void {
  notify(engine, source, "scene:stack", stack, entries);
}

/** `scene:error`: `scene` failed to enter with `error`. */
export function notifyError(engine: NotifyEngine, scene: GwenSceneName, error: unknown): void {
  notify(engine, `scene:${scene}`, "scene:error", { scene, error });
}
