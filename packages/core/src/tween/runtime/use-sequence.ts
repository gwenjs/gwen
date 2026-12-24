/**
 * @file RFC-03 — useSequence factory
 *
 * Provides the {@link useSequence} factory for composing multiple tween
 * animations and timed delays into a single ordered sequence.
 *
 * @since 1.0.0
 */

import { useEngine } from "../../engine/engine-local";
import { GwenError } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated";
import { uncheckedAt } from "@gwenjs/kit";
import { getTweenManager } from "./tween-manager";
import { GwenScope } from "../../context/scope.js";
import { _currentActor } from "../../context/current-actor.js";
import type { SequenceHandle, SequenceStep, TweenHandle } from "./tween-types";

// ── useSequence ────────────────────────────────────────────────────────────

/**
 * Creates a {@link SequenceHandle} that plays a series of tween animations
 * and/or timed waits in order.
 *
 * Must be called inside an active engine context (inside `defineSystem()`,
 * `defineActor()`, or `engine.run()`) because it allocates tween slots from
 * the engine's {@link TweenPool} to implement `{ wait }` steps.
 *
 * **Step types:**
 * - `{ tween, from, to }` — plays an existing {@link TweenHandle} from `from`
 *   to `to` and advances to the next step when the tween completes.
 * - `{ wait }` — pauses the sequence for `wait` seconds using a freshly
 *   claimed pool slot that is released immediately after it completes.
 *
 * **Notes:**
 * - **Calling `sequence.play()` internally calls `tween.play()` on each step,
 *   which clears any previously registered `onComplete` callbacks on the tween
 *   handle.** Register `onComplete` on the sequence itself (via
 *   `sequence.onComplete()`), not on individual tween handles.
 * - Calling `play()` while the sequence is already running restarts it from
 *   step 0.
 * - Each `{ wait }` step claims one pool slot for its duration and releases it
 *   when complete, so no slots are held between steps.
 * - A sequence made in an actor factory ends with its actor: `play()` then does nothing. It is
 *   reset when the actor goes back to its pool, and stays silent until `play()`.
 * - For a delay in each life, call `play()` in `onStart` and in `onEnable`.
 *
 * @param steps - Ordered list of {@link SequenceStep} entries to execute.
 * @returns A {@link SequenceHandle} with `play`, `pause`, `reset`, and
 *          `onComplete` methods.
 * @throws {GwenContextError} If called outside an active engine context.
 * @throws {GwenError} code `CORE:TWEEN_POOL_EXHAUSTED` when a wait step cannot claim a slot
 *   because the pool uses the `'drop'` policy and is exhausted. The step runs from `play()` or
 *   from the update that finishes the step before it. Before this check the step threw a `TypeError`.
 *
 * @example
 * ```typescript
 * const seq = useSequence([
 *   { tween: fadeIn,  from: 0, to: 1   },
 *   { wait: 0.5 },
 *   { tween: moveX,   from: 0, to: 200 },
 *   { tween: fadeOut, from: 1, to: 0   },
 * ])
 *
 * seq.play()
 * seq.onComplete(() => console.log('sequence done'))
 * ```
 *
 * @since 1.0.0
 */
export function useSequence(steps: SequenceStep[]): SequenceHandle {
  const engine = useEngine("useSequence");
  const manager = getTweenManager(engine);
  // Read once, here: a wait step is claimed later, from a tween callback, outside any scope.
  const gate = GwenScope.current();

  // ── Internal state ──────────────────────────────────────────────────────────

  /** Index of the step currently running or about to run next. */
  let _currentStep = 0;

  /** Whether the sequence is actively progressing through steps. */
  let _playing = false;

  /** `true` once the actor that made the sequence has ended. */
  let _ended = false;

  /** The active wait slot currently executing (if any), or null. */
  let _activeWaitSlot: TweenHandle<number> | null = null;

  /** Registered completion callbacks — fired once when all steps finish. */
  const _completeCbs: Array<() => void> = [];

  // ── Step runner ─────────────────────────────────────────────────────────────

  /**
   * Execute the step at `index`.
   *
   * When the step finishes it recursively calls itself with `index + 1`,
   * forming a lightweight completion-callback chain.  When `index` is past the
   * end of the steps array the sequence is marked as done and all registered
   * `onComplete` callbacks are fired.
   *
   * For `{ wait }` steps a temporary pool slot is claimed just-in-time and
   * released as soon as the wait completes, keeping pool pressure minimal.
   *
   * @param index - Zero-based index of the step to run.
   */
  function _runStep(index: number): void {
    // All steps have finished.
    if (index >= steps.length) {
      _playing = false;
      for (let i = 0; i < _completeCbs.length; i++) {
        uncheckedAt(_completeCbs, i)();
      }
      return;
    }

    _currentStep = index;
    const step = uncheckedAt(steps, index);

    if ("wait" in step) {
      // ── Wait step ────────────────────────────────────────────────────────────
      //
      // Claim a temporary number tween for the wait duration (0 → 1).
      // Store the slot on the instance so pause()/reset() can access it.
      // The slot is released immediately after completion so it returns to
      // the pool without occupying a slot between steps.
      const waitDuration = step.wait;
      // Policy is 'grow' (default) or 'throw' in typical engine usage.
      // Under 'drop' policy with an exhausted pool, claim() returns null and the
      // sequence throws CORE:TWEEN_POOL_EXHAUSTED — callers must not use 'drop' policy with useSequence.
      const waitSlot = manager.claim<number>({ duration: waitDuration }, gate);
      if (waitSlot === null) {
        throw new GwenError(
          CoreErrorCodes.TWEEN_POOL_EXHAUSTED,
          "The tween pool dropped the wait step of the sequence.",
          {
            composable: "useSequence",
            hint: __GWEN_DEV__ ? "Do not use the 'drop' pool policy with useSequence." : undefined,
          },
        );
      }
      _activeWaitSlot = waitSlot;
      waitSlot.play({ from: 0, to: 1 });
      waitSlot.onComplete(() => {
        manager.release(waitSlot);
        _activeWaitSlot = null;
        // Guard: only advance if the sequence is still playing (not paused/reset).
        if (_playing) {
          _runStep(index + 1);
        }
      });
    } else {
      // ── Tween step ───────────────────────────────────────────────────────────
      step.tween.play({ from: step.from, to: step.to });
      step.tween.onComplete(() => {
        if (_playing) {
          _runStep(index + 1);
        }
      });
    }
  }

  // ── Public handle ────────────────────────────────────────────────────────────

  const handle: SequenceHandle = {
    /**
     * Start playing the sequence from step 0.
     *
     * If the sequence is already playing it is restarted from the beginning.
     *
     * @since 1.0.0
     */
    play(): void {
      if (_ended) return;
      _playing = true;
      _currentStep = 0;
      _runStep(0);
    },

    /**
     * Pause the currently executing tween or wait step.
     *
     * Sets `_playing` to `false` so in-flight completion callbacks will not
     * advance to the next step. The active tween step (if any) is also paused
     * on its handle. If a wait step is active, it is paused as well.
     *
     * @since 1.0.0
     */
    pause(): void {
      _playing = false;
      const step = steps[_currentStep];
      if (step !== undefined && "tween" in step) {
        step.tween.pause();
      }
      if (_activeWaitSlot) {
        _activeWaitSlot.pause();
      }
    },

    /**
     * Reset the sequence to step 0 without starting playback.
     *
     * Also resets the active tween step (if any) back to its initial state.
     * If a wait step is active, it is paused and its slot is released back to
     * the pool.
     *
     * @since 1.0.0
     */
    reset(): void {
      _playing = false;
      const step = steps[_currentStep];
      if (step !== undefined && "tween" in step) {
        step.tween.reset();
      }
      if (_activeWaitSlot) {
        _activeWaitSlot.pause();
        manager.release(_activeWaitSlot);
        _activeWaitSlot = null;
      }
      _currentStep = 0;
    },

    /**
     * Register a callback that fires when all steps have completed.
     *
     * Multiple callbacks may be registered; they are invoked in registration
     * order after the final step finishes.
     *
     * @param cb - Zero-argument callback function.
     * @since 1.0.0
     */
    onComplete(cb: () => void): void {
      _completeCbs.push(cb);
    },
  };

  const actor = _currentActor.slot?.get();
  if (actor) {
    actor.instance._release.push(() => handle.reset());
    gate?.onCleanup(() => {
      handle.reset();
      _ended = true;
    });
  }

  return handle;
}
