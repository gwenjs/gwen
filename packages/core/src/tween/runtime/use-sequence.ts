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
import { TweenSlot } from "./tween-pool";
import { GwenScope } from "../../context/scope.js";
import { _currentActor } from "../../context/current-actor.js";
import type { SequenceHandle, SequenceStep, TweenHandle } from "./tween-types";

// ── useSequence ────────────────────────────────────────────────────────────

/** Rounding slack of a wait, as in `useTimer`. A wait within it is a wait of 0. */
const EPS = 1e-9;

/**
 * Creates a {@link SequenceHandle} that plays a series of tween animations
 * and/or timed waits in order, with function steps.
 *
 * Must be called inside an active engine context (inside `defineSystem()`,
 * `defineActor()`, or `engine.run()`) because it allocates tween slots from
 * the engine's {@link TweenPool} to implement `{ wait }` steps.
 *
 * **Step types:**
 * - `{ tween, from, to }` — plays an existing {@link TweenHandle} from `from`
 *   to `to` and advances to the next step when the tween completes.
 * - `{ wait }` — waits `wait` seconds in a freshly claimed pool slot that is released
 *   immediately after it completes. `{ wait: 0 }` waits for the next update.
 * - a function, called with no argument. What it returns is ignored.
 *
 * **Repeat:** with `{ repeat: true }` the first step follows the last one, and `onComplete` runs at
 * the end of each cycle. A cycle that takes no game time runs once per update.
 *
 * **Time:** the time past the end of a wait counts for the next wait, function steps in between
 * and the next cycle included, so several steps may run in one update. A tween step and a wait of 0
 * end that leftover: a wait after a tween step counts from the update that ends the tween.
 *
 * **Notes:**
 * - **Calling `sequence.play()` internally calls `tween.play()` on each step,
 *   which clears any previously registered `onComplete` callbacks on the tween
 *   handle.** Register `onComplete` on the sequence itself (via
 *   `sequence.onComplete()`), not on individual tween handles.
 * - Calling `play()` while the sequence is already running restarts it from
 *   step 0.
 * - A step may call `play()`, `pause()` or `reset()`; one that throws stops the sequence. A
 *   `play()` with no wait or tween before it runs on the next update. There is no resume.
 * - Each `{ wait }` step claims one pool slot for its duration and releases it
 *   when complete, so no slots are held between steps.
 * - A sequence made in an actor factory ends with its actor: `play()` then does nothing. It is
 *   reset when the actor goes back to its pool, and stays silent until `play()`.
 * - For a delay in each life, call `play()` in `onStart` and in `onEnable`.
 *
 * @param steps - Ordered list of {@link SequenceStep} entries to execute.
 * @param options - `repeat`: start again at the first step after the last one.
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
export function useSequence(
  steps: SequenceStep[],
  options?: { readonly repeat?: boolean },
): SequenceHandle {
  const engine = useEngine("useSequence");
  const manager = getTweenManager(engine);
  // Read once, here: a wait step is claimed later, from a tween callback, outside any scope.
  const gate = GwenScope.current();
  const repeat = options?.repeat === true;

  // ── Internal state ──────────────────────────────────────────────────────────

  /** Index of the step currently running or about to run next. */
  let _currentStep = 0;

  /** Moves on at each stop and each finished tween step: what was started before does nothing. */
  let _turn = 0;

  /** `true` while steps run that no game time separates from their `play()`. */
  let _instant = false;

  /** `true` once the actor that made the sequence has ended. */
  let _ended = false;

  /** Seconds the last wait ran past its end: the next wait counts them. */
  let _carry = 0;

  /** `true` once the cycle met a wait or a tween: it took an update. */
  let _waited = false;

  /** The active wait slot currently executing (if any), or null. */
  let _activeWaitSlot: TweenHandle<number> | null = null;

  /** Registered completion callbacks — fired when all steps finish. */
  const _completeCbs: Array<() => void> = [];

  /** Leave the current run: what it started moves nothing on, and its wait slot is free. */
  function _leave(): void {
    _turn++;
    if (_activeWaitSlot) {
      manager.release(_activeWaitSlot);
      _activeWaitSlot = null;
    }
  }

  // ── Step runner ─────────────────────────────────────────────────────────────

  /** Run from `index`, as `play()` or a finished step asks. A step that throws stops the run. */
  function _run(index: number): void {
    const outer = _instant;
    _instant = index === 0;
    try {
      _runSteps(index);
    } catch (error) {
      _leave();
      throw error;
    } finally {
      _instant = outer;
    }
  }

  /**
   * Claim a slot and run from step `next` once `seconds` have passed. With 0, on the next update,
   * and not on a held one, whose `dt` is 0. The slot goes back to the pool when it completes.
   */
  function _sleep(next: number, seconds: number): void {
    // Under the 'drop' policy with an exhausted pool, claim() returns null.
    const waitSlot = manager.claim<number>(
      { duration: seconds > 0 ? seconds - EPS : Number.MIN_VALUE },
      gate,
    );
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
    _carry = 0;
    _activeWaitSlot = waitSlot;
    waitSlot.play({ from: 0, to: 1 });
    waitSlot.onComplete(() => {
      // Read before the release, which clears the slot.
      if (seconds > 0 && waitSlot instanceof TweenSlot) _carry = waitSlot._elapsed - seconds;
      manager.release(waitSlot);
      _activeWaitSlot = null;
      _run(next);
    });
  }

  /**
   * Run the steps from `from` until one has to wait. Past the last step, fire `onComplete`, then
   * stop, or go on at step 0 with `repeat`. A loop, so many short cycles do not grow the stack.
   */
  function _runSteps(from: number): void {
    const turn = _turn;
    // A step or `onComplete` may stop or restart the sequence: the loop then ends.
    for (let index = from; turn === _turn; index++) {
      if (index >= steps.length) {
        for (let i = 0; i < _completeCbs.length; i++) {
          uncheckedAt(_completeCbs, i)();
        }
        if (!repeat || turn !== _turn) return;
        // No wait and no tween: the cycle took no update, so the next one waits for one.
        if (!_waited) return _sleep(0, 0);
        _waited = false;
        index = -1;
        continue;
      }

      _currentStep = index;
      const step: SequenceStep = uncheckedAt(steps, index);

      if (typeof step === "function") {
        step();
        continue;
      }
      _waited = true;

      if ("wait" in step) {
        if (!(step.wait > EPS)) return _sleep(index + 1, 0);
        const need = step.wait - _carry;
        if (need > EPS) return _sleep(index + 1, need);
        _carry = -need;
        continue;
      }

      const { tween } = step;
      _carry = 0;
      tween.play({ from: step.from, to: step.to });
      tween.onComplete(() => {
        // Stopped, or a `loop` or `yoyo` tween that completes again: move on once.
        if (turn !== _turn) return;
        _turn++;
        // A tween of 0 s also ends on a held update: with `repeat`, what follows waits.
        const held = tween instanceof TweenSlot && tween._duration <= 0 && tween._elapsed === 0;
        if (repeat && held) _sleep(index + 1, 0);
        else _run(index + 1);
      });
      return;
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
      // A restart that took no time waits for the next update: no recursion.
      const later = _instant;
      _leave(); // No tween is paused: a finished run may leave it to another owner.
      _carry = 0;
      if (later) _sleep(0, 0);
      else _run(0);
    },

    /**
     * Pause the currently executing tween or wait step.
     *
     * There is no resume. The active tween step (if any) is paused on its handle,
     * and the slot of an active wait step goes back to the pool.
     *
     * @since 1.0.0
     */
    pause(): void {
      _leave();
      const step = steps[_currentStep];
      if (step !== undefined && "tween" in step) {
        step.tween.pause();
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
      handle.pause();
      const step = steps[_currentStep];
      if (step !== undefined && "tween" in step) {
        step.tween.reset();
      }
      _currentStep = 0;
    },

    /**
     * Register a callback that fires when all steps have completed, at each cycle with `repeat`.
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
