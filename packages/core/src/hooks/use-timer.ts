/**
 * @file useTimer: a timer owned by the current scope.
 *
 * It counts on the clock of that scope: it stands still while the scope is paused, and it ends
 * with the scope. With no current scope it runs on the engine bus until it fires or is cancelled.
 *
 * @module
 */

import { requireEngine } from "../engine/context.js";
import { GwenScope } from "../context/scope.js";

/** Rounding slack of the countdown: `0.1 - 6 / 60` is a hair above 0 in floating point. */
const EPS = 1e-9;

/** A running timer. */
export interface TimerHandle {
  /** Seconds left before the next call. Never below 0. */
  readonly remaining: number;
  /** `true` once a one-shot timer fired, or once the timer was cancelled. */
  readonly done: boolean;
  /** Stop the timer. A second call does nothing. */
  cancel(): void;
}

/** Options of {@link useTimer}. */
export interface TimerOptions {
  /** Call every `seconds` instead of once. With `seconds` 0, or within the rounding slack of 0 (1e-9), the timer is a one-shot. */
  readonly repeat?: boolean;
}

/**
 * Call `fn` once `seconds` of scope time have passed, or every `seconds` with `repeat`.
 *
 * A timer fires on the first update at the earliest, also with `seconds` 0.
 *
 * @param seconds - Time before the call, in seconds of the scope clock.
 * @param fn - Callback, called with no argument.
 * @param options - See {@link TimerOptions}.
 * @returns The handle of the timer.
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` when no engine is current.
 *
 * @example
 * ```ts
 * const bomb = useTimer(3, () => explode());
 * bomb.cancel();
 * ```
 */
export function useTimer(seconds: number, fn: () => void, options?: TimerOptions): TimerHandle {
  const engine = requireEngine("useTimer");
  const scope = GwenScope.current();
  const repeat = options?.repeat === true && seconds > EPS;
  let left = seconds;
  let done = false;
  let off: () => void = () => {};

  const tick = (dt: number): void => {
    if (done) return;
    left -= dt;
    while (left <= EPS && !done) {
      if (repeat) left += seconds;
      else {
        done = true;
        off();
      }
      fn();
    }
  };

  off =
    scope === null ? engine.hooks.hook("engine:update", tick) : scope.hook("engine:update", tick);

  return {
    get remaining() {
      return left <= EPS ? 0 : left;
    },
    get done() {
      return done;
    },
    cancel() {
      if (done) return;
      done = true;
      off();
    },
  };
}
