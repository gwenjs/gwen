/**
 * @file The two gates of a move between two scenes: the hooks `scene:transition:leave` (before the
 * leave) and `scene:transition:enter` (after the enter). A gate that does not end is cut after
 * `MAX_TRANSITION_SECONDS` of engine real time: one warning, the move goes on. The time is read on
 * `engine:afterTick`, so a hold of the simulation does not stop it. No wall-clock timer.
 */

import type { GwenSceneName } from "@gwenjs/schema";
import type { requireEngine } from "../../engine/context";

type SceneEngine = ReturnType<typeof requireEngine>;

/** Seconds of engine real time a gate may take before it is cut. */
export const MAX_TRANSITION_SECONDS = 5;

/** Call the hook of `kind`. A handler that throws at once rejects, as one that rejects later. */
async function callGate(
  engine: SceneEngine,
  kind: "leave" | "enter",
  payload: { from: GwenSceneName; to: GwenSceneName },
): Promise<void> {
  if (kind === "leave") await engine.hooks.callHook("scene:transition:leave", payload);
  else await engine.hooks.callHook("scene:transition:enter", payload);
}

/**
 * Await the hook of `kind` with `{ from, to }`, for at most `MAX_TRANSITION_SECONDS`. A hook that
 * rejects before the cut rejects the gate with its error. The `engine:afterTick` listener is gone
 * once the gate ends, cut or not.
 */
export function transitionGate(
  engine: SceneEngine,
  kind: "leave" | "enter",
  from: GwenSceneName,
  to: GwenSceneName,
): Promise<void> {
  const step = callGate(engine, kind, { from, to });
  return new Promise<void>((resolve, reject) => {
    let left = MAX_TRANSITION_SECONDS;
    const unhook = engine.hooks.hook("engine:afterTick", () => {
      left -= engine.time.realDeltaTime;
      if (left > 0) return;
      unhook();
      engine.logger.warn(
        `[scene] The ${kind} transition from "${from}" to "${to}" did not end within ${MAX_TRANSITION_SECONDS} s. The navigation goes on without it.`,
      );
      resolve();
    });
    step.then(
      () => {
        unhook();
        resolve();
      },
      (error: unknown) => {
        unhook();
        reject(error);
      },
    );
  });
}
