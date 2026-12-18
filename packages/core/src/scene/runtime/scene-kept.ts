/** @file The scenes a `push` left asleep (`keepAlive`): put to sleep, woken by `back` or when the push fails, destroyed with their entry. */

import type { GwenSceneName } from "@gwenjs/schema";
import type { requireEngine } from "../../engine/context";
import type { Entry } from "./scene-history";
import { leaveInstance, sleepInstance, wakeInstance } from "./scene-instances";
import type { SceneInstance } from "./scene-instances";

type SceneEngine = ReturnType<typeof requireEngine>;

/** The instances asleep, by the history entry they were left from: each lives as long as its entry. */
export type Kept = Map<Entry, SceneInstance>;

/** Runs an `onEnter` or `onExit` task. In dev it counts as a handler in flight, for the await trap. */
export type RunHandler = (task: () => Promise<void>) => Promise<void>;

/**
 * Put `from` to sleep for `to`, kept under `entry`. The scene does not leave: `scene:beforeLeave`
 * and `scene:leave` stay silent, so what it owns (its actors) is not released.
 */
export async function sleepScene(
  engine: SceneEngine,
  kept: Kept,
  from: SceneInstance,
  to: GwenSceneName,
  entry: Entry,
  run: RunHandler,
): Promise<void> {
  await run(() => sleepInstance(engine, from, to));
  kept.set(entry, from);
}

/** Wake `instance`, kept under `entry`, for a `back` or a failed push, from `from`. It is no longer kept. */
export async function wakeKept(
  engine: SceneEngine,
  kept: Kept,
  entry: Entry,
  instance: SceneInstance,
  from: GwenSceneName | null,
  run: RunHandler,
): Promise<SceneInstance> {
  kept.delete(entry);
  await run(() => wakeInstance(engine, instance, from, entry.params));
  return instance;
}

/** Destroy the kept instances whose history entry is gone (a `clear`, or the oldest one dropped). */
export async function dropOrphans(
  engine: SceneEngine,
  kept: Kept,
  history: readonly Entry[],
  run: RunHandler,
): Promise<void> {
  for (const [entry, instance] of kept) {
    if (history.includes(entry)) continue;
    kept.delete(entry);
    try {
      await run(() => leaveInstance(engine, instance));
    } catch (error) {
      engine.logger.child("scene-setup").error("a kept scene failed to be destroyed", {
        scene: instance.name,
        error: String(error),
      });
    }
  }
}
