/** @file The scenes a `push` left asleep (`keepAlive`): put to sleep, woken by `back` or when the push fails, destroyed with their entry. */

import type { GwenSceneName } from "@gwenjs/schema";
import { addOnStop } from "../../context/scope-halt.js";
import type { requireEngine } from "../../engine/context";
import { unwrapEngine } from "../../engine/engine-local.js";
import { KEEPALIVE } from "./scene-flags";
import type { Entry } from "./scene-history";
import { wakeEntities } from "./scene-dormant";
import { leaveInstance, sleepInstance, wakeInstance } from "./scene-instances";
import type { SceneInstance } from "./scene-instances";

type SceneEngine = ReturnType<typeof requireEngine>;

/** The instances asleep, by the history entry they were left from: each lives as long as its entry. */
export type Kept = Map<Entry, SceneInstance>;

/** What `sleeping` reads when nothing sleeps: one frozen array, the same at each read. */
const NO_SLEEPERS: readonly string[] = Object.freeze([]);

/** The names of the scenes asleep, oldest first (a `Map` keeps the order they were put to sleep). */
export function sleepingOf(kept: Kept): readonly string[] {
  return KEEPALIVE && kept.size > 0
    ? Array.from(kept.values(), (instance) => instance.name)
    : NO_SLEEPERS;
}

/** Stopping the engine destroys every live instance, the sleeping ones too: forget them. */
export function forgetKeptOnStop(engine: SceneEngine, kept: Kept): void {
  if (KEEPALIVE) addOnStop(unwrapEngine(engine), () => kept.clear());
}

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

/** The most scenes asleep at once: past it the oldest is released. */
export const MAX_KEPT = 4;

/** Destroy the kept `instance` of `entry`. A cleanup that throws is logged. */
export async function release(
  engine: SceneEngine,
  kept: Kept,
  entry: Entry,
  instance: SceneInstance,
  run: RunHandler,
): Promise<void> {
  kept.delete(entry);
  try {
    // Its sleep set entities dormant that nothing else wakes: hand them back before it goes.
    wakeEntities(engine, instance.scope);
    await run(() => leaveInstance(engine, instance));
  } catch (error) {
    engine.logger.child("scene-setup").error("a kept scene failed to be destroyed", {
      scene: instance.name,
      error: String(error),
    });
  }
}

/**
 * Destroy the kept instances whose history entry is gone (a `clear`, or the oldest one dropped),
 * then the oldest ones past {@link MAX_KEPT}. A released one keeps its history entry: a `back` to
 * it builds a fresh instance.
 */
export async function dropOrphans(
  engine: SceneEngine,
  kept: Kept,
  history: readonly Entry[],
  run: RunHandler,
): Promise<void> {
  for (const [entry, instance] of kept) {
    if (!history.includes(entry)) await release(engine, kept, entry, instance, run);
  }
  for (const [entry, instance] of kept) {
    if (kept.size <= MAX_KEPT) break;
    await release(engine, kept, entry, instance, run);
  }
}
