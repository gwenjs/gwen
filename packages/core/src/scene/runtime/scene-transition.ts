/**
 * @file The gates of a move between two scenes: the hooks `scene:transition:leave` (before the
 * leave) and `scene:transition:enter` (after the enter). One that does not end is cut after
 * `MAX_TRANSITION_SECONDS` of engine real time, read on `engine:afterTick` (a hold does not stop
 * it, no wall-clock timer): one warning, the move goes on. A gate also runs the transition
 * callbacks of a scene: the hook then `onTransitionExit` on the leave, `onTransitionEnter` then
 * the hook on the enter. The hook and its callbacks share the one cap.
 */

import type { GwenSceneName } from "@gwenjs/schema";
import type { requireEngine } from "../../engine/context";
import type { SceneTransitionCallback } from "./scene-context";

type SceneEngine = ReturnType<typeof requireEngine>;

/** Seconds of engine real time a gate may take before it is cut. */
export const MAX_TRANSITION_SECONDS = 5;

/**
 * Run the gate of `kind`, in order, one step at a time: on the leave the hook then `callbacks`,
 * on the enter `callbacks` then the hook. A step that throws at once rejects like a later one.
 * Once `cut.done` is set the move went on without the gate: no later step runs.
 */
async function callGate(
  engine: SceneEngine,
  kind: "leave" | "enter",
  payload: { from: GwenSceneName; to: GwenSceneName },
  callbacks: readonly SceneTransitionCallback[],
  cut: { done: boolean },
): Promise<void> {
  if (kind === "leave") await engine.hooks.callHook("scene:transition:leave", payload);
  for (const cb of callbacks) {
    if (cut.done) return;
    await engine.run(() => cb({ from: payload.from, to: payload.to }));
  }
  if (cut.done) return;
  if (kind === "enter") await engine.hooks.callHook("scene:transition:enter", payload);
}

/**
 * Await the gate of `kind` with `{ from, to }`: the hook and `callbacks`, for at most
 * `MAX_TRANSITION_SECONDS` in all. A step that rejects before the cut rejects the gate with its
 * error, and the steps after it do not run. The `engine:afterTick` listener is gone
 * once the gate ends, cut or not.
 */
export function transitionGate(
  engine: SceneEngine,
  kind: "leave" | "enter",
  from: GwenSceneName,
  to: GwenSceneName,
  callbacks: readonly SceneTransitionCallback[] = [],
): Promise<void> {
  const cut = { done: false };
  const step = callGate(engine, kind, { from, to }, callbacks, cut);
  return new Promise<void>((resolve, reject) => {
    let left = MAX_TRANSITION_SECONDS;
    const unhook = engine.hooks.hook("engine:afterTick", () => {
      left -= engine.time.realDeltaTime;
      if (left > 0) return;
      unhook();
      cut.done = true;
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
