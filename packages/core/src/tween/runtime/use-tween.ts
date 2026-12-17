/**
 * @file RFC-03 — useTween composable
 *
 * Provides the {@link useTween} composable for animating values from within
 * engine contexts such as `defineSystem()`, `defineActor()`, or `engine.run()`.
 *
 * @since 1.0.0
 */

import { useEngine } from "../../engine/engine-local";
import { getTweenManager } from "./tween-manager";
import { onCleanupIfActive } from "../../cleanup-context";
import { GwenScope } from "../../context/scope.js";
import type { TweenableValue, TweenOptions, TweenHandle } from "./tween-types";

// ── useTween ──────────────────────────────────────────────────────────────────

/**
 * Returns a tween handle for animating a value of type T over time.
 *
 * Must be called inside an active engine context (inside `defineSystem()`,
 * `defineActor()`, or `engine.run()`).
 *
 * The returned handle is backed by a slot from the engine's {@link TweenPool}.
 * The tween belongs to the current scope: it stands still while that scope is paused,
 * and its slot is released when the scope is disposed. With no current scope it ticks on
 * every frame and stays claimed until `manager.release(slot)`.
 *
 * @typeParam T - The type of value to animate: `number`, `Vec2`, `Vec3`, or `Color`.
 * @param options - Tween configuration (duration, easing, loop, yoyo).
 * @returns A {@link TweenHandle}, or `null` when the pool policy is `drop` and the pool is exhausted.
 * @throws {GwenContextError} If called outside an active engine context.
 *
 * @example
 * ```typescript
 * const fade = useTween<number>({ duration: 0.4, easing: 'easeOutQuad' })
 * fade.play({ from: 1, to: 0 })
 * fade.onComplete(() => actor.destroy())
 * ```
 *
 * @since 1.0.0
 */
export function useTween<T extends TweenableValue>(
  options: TweenOptions<T>,
): TweenHandle<T> | null {
  const engine = useEngine("useTween");
  const manager = getTweenManager(engine);
  const handle = manager.claim(options, GwenScope.current());
  if (handle !== null) onCleanupIfActive(() => manager.release(handle));
  return handle;
}
