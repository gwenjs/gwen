/**
 * Fixed-size object pool for tween animations.
 *
 * Provides zero-allocation tween gameplay via pre-allocated {@link TweenSlot} objects.
 * The pool reserves a fixed number of slots upfront. Each slot is a complete
 * {@link TweenHandle} implementation that mutates in place during playback.
 *
 * @since 1.0.0
 */

import { EASING_MAP } from "./easing";
import type { TweenGate, TweenHandle, TweenOptions, TweenableValue } from "./tween-types";
import { lerp } from "@gwenjs/math";
import { GwenError, type IGwenLogger } from "@gwenjs/schema";
import { GwenConfigError } from "../../engine/config-error";
import { CoreErrorCodes } from "../../errors.generated";
import { uncheckedAt } from "@gwenjs/kit";
import { popUnchecked } from "../../internal/unchecked.js";

// ── TweenPoolPolicy ──────────────────────────────────────────────────────────

/**
 * Controls how {@link TweenPool} responds when all slots are in use.
 *
 * @example
 * ```typescript
 * const pool = new TweenPool(64, { onExhausted: 'grow', growthFactor: 2, maxSize: 512 });
 * ```
 *
 * @since 1.0.0
 */
export interface TweenPoolPolicy {
  /**
   * Strategy to apply when every slot is claimed:
   * - `'grow'`  — allocate more slots (up to `maxSize`) and emit a warn log (default)
   * - `'throw'` — throw `GwenError` `CORE:TWEEN_POOL_EXHAUSTED` immediately
   * - `'drop'`  — silently return `null`; the caller must handle the null return value
   */
  onExhausted: "grow" | "throw" | "drop";
  /**
   * Multiplier applied to the current pool size when growing.
   * @default 2
   */
  growthFactor?: number;
  /**
   * Hard upper bound on the pool size. Growth stops when this is reached.
   * @default Infinity
   */
  maxSize?: number;
  /**
   * Fraction of capacity at which a `debug` log is emitted as an early warning.
   * For example `0.75` fires when 75 % of slots are claimed.
   * @default 0.75
   */
  warnAt?: number;
}

/**
 * Resolved (all fields present) version of {@link TweenPoolPolicy}.
 * Used internally after merging user-supplied policy with defaults.
 *
 * @internal
 */
type ResolvedTweenPoolPolicy = Required<TweenPoolPolicy>;

/** Default policy applied when none is provided to the {@link TweenPool} constructor. */
const DEFAULT_POLICY: ResolvedTweenPoolPolicy = {
  onExhausted: "grow",
  growthFactor: 2,
  maxSize: Infinity,
  warnAt: 0.75,
} as const;

// ── Type Aliases ─────────────────────────────────────────────────────────────

/**
 * Value type identifier for interpolation dispatch.
 *
 * @internal
 */
type ValueType = "number" | "vec2" | "vec3" | "color";

// ── TweenSlot: The pooled tween object ───────────────────────────────────────

/**
 * A pre-allocated slot that implements the {@link TweenHandle} interface.
 * Slots are mutable in place and mutate during gameplay without heap allocation.
 *
 * @internal
 */
export class TweenSlot implements TweenHandle<TweenableValue> {
  // ─ Configuration (set on play()) ────────────────────────────────────────
  private _from: TweenableValue = 0;
  private _to: TweenableValue = 0;
  private _duration: number = 1;
  private _easingFn: (t: number) => number = (t: number) => t;
  private _loop: boolean = false;
  private _yoyo: boolean = false;

  // ─ Runtime state ────────────────────────────────────────────────────────
  private _value: TweenableValue = 0;
  private _playing: boolean = false;
  private _elapsed: number = 0;
  private _completeCbs: Array<() => void> = [];
  private _valueType: ValueType = "number";
  private _onReturnLeg: boolean = false; // True during yoyo reverse

  /** The scope clock this tween follows. Null: no owner, it ticks on every frame. */
  _gate: TweenGate | null = null;

  // ─ Pre-allocated scratch objects for zero-alloc vector updates ──────────
  private readonly _vec2Scratch = { x: 0, y: 0 };
  private readonly _vec3Scratch = { x: 0, y: 0, z: 0 };
  private readonly _colorScratch = { r: 0, g: 0, b: 0, a: 0 };

  /**
   * Current interpolated value of the tween.
   * Updated automatically each frame via {@link tick}.
   *
   * @readonly
   * @since 1.0.0
   */
  get value(): TweenableValue {
    return this._value;
  }

  /**
   * Whether the tween is currently animating.
   *
   * @readonly
   * @since 1.0.0
   */
  get playing(): boolean {
    return this._playing;
  }

  /**
   * Start a new tween animation from `from` to `to`.
   * Immediately updates {@link value} to `from`.
   * Sets {@link playing} to true.
   *
   * Clears previously registered onComplete listeners before starting.
   *
   * Can be called while a tween is already playing to restart it.
   *
   * @param targets - Animation targets: `{ from: T; to: T }`
   * @since 1.0.0
   */
  play(targets: { from: TweenableValue; to: TweenableValue }): void {
    this._completeCbs.length = 0;
    this._from = targets.from;
    this._to = targets.to;
    this._value = targets.from;
    this._elapsed = 0;
    this._playing = true;
    this._onReturnLeg = false;
    this._detectValueType(targets.from);
  }

  /**
   * Pause the tween at its current position.
   * Sets {@link playing} to false, preserves {@link value}.
   *
   * @since 1.0.0
   */
  pause(): void {
    this._playing = false;
  }

  /**
   * Resume animation from the current {@link value}.
   * Sets {@link playing} to true.
   * Has no effect if already playing or if play() has never been called.
   *
   * @since 1.0.0
   */
  resume(): void {
    if (this._from !== undefined) {
      this._playing = true;
    }
  }

  /**
   * Stop and reset the tween to its initial `from` value.
   * Sets {@link playing} to false.
   *
   * @since 1.0.0
   */
  reset(): void {
    this._playing = false;
    this._elapsed = 0;
    this._value = this._from;
    this._onReturnLeg = false;
  }

  /**
   * Register a callback to fire when the tween completes a cycle.
   * For looping tweens, fires at the end of each cycle.
   * For non-looping tweens, fires exactly once when duration is reached.
   *
   * @param cb - Callback function (no arguments)
   * @since 1.0.0
   */
  onComplete(cb: () => void): void {
    this._completeCbs.push(cb);
  }

  /**
   * Advance the tween by `dt` seconds.
   * Updates {@link value} via interpolation and fires {@link onComplete} callbacks.
   *
   * **Mutation:**
   * - Mutates `_elapsed`, `_value`, `_playing`, `_onReturnLeg` in place
   * - Never allocates new objects — all updates are direct property mutations
   *
   * @param dt - Time delta in seconds
   * @since 1.0.0
   */
  tick(dt: number): void {
    if (!this._playing) {
      return;
    }

    // Advance elapsed time
    this._elapsed += dt;

    // Determine if we've completed a cycle
    const cycleComplete = this._elapsed >= this._duration;

    // Clamp t to [0, 1] for the easing function
    const t = Math.min(this._elapsed / this._duration, 1);

    // Apply easing function
    let easedT = this._easingFn(t);

    // If yoyo and on return leg, reverse the eased value
    if (this._yoyo && this._onReturnLeg) {
      easedT = 1 - easedT;
    }

    // Compute interpolated value
    this._updateValue(easedT);

    // Handle cycle completion
    if (cycleComplete) {
      // Fire complete callbacks
      for (let i = 0; i < this._completeCbs.length; i++) {
        const cb = this._completeCbs[i];
        if (cb !== undefined) cb();
      }

      if (this._loop) {
        // For looping: restart from beginning, toggle direction if yoyo enabled
        this._elapsed -= this._duration;
        if (this._yoyo) {
          this._onReturnLeg = !this._onReturnLeg;
        }
      } else if (this._yoyo) {
        if (this._onReturnLeg) {
          // Return leg done — full yoyo cycle complete, STOP
          this._playing = false;
          this._onReturnLeg = false;
          this._elapsed = 0;
        } else {
          // Forward leg done — start return leg
          this._onReturnLeg = true;
          this._elapsed -= this._duration;
        }
      } else {
        // Non-looping, non-yoyo: stop
        this._playing = false;
        this._elapsed = this._duration;
      }
    }
  }

  // ─ Internal configuration methods (called by TweenPool) ──────────────────

  /**
   * Configure this slot with options from a TweenOptions object.
   * Called by TweenPool during claim().
   *
   * @internal
   */
  _configure(options: TweenOptions<TweenableValue>): void {
    this._gate = null;
    this._duration = options.duration;
    this._loop = options.loop ?? false;
    this._yoyo = options.yoyo ?? false;

    // Resolve easing function
    if (typeof options.easing === "string") {
      this._easingFn = EASING_MAP[options.easing] ?? ((t: number) => t);
    } else if (typeof options.easing === "function") {
      this._easingFn = options.easing;
    } else {
      this._easingFn = (t: number) => t; // default: linear
    }
  }

  /**
   * Reset this slot to a pristine state for reuse.
   * Called by TweenPool during release().
   *
   * @internal
   */
  _reset(): void {
    this._from = 0;
    this._to = 0;
    this._value = 0;
    this._duration = 1;
    this._easingFn = (t: number) => t;
    this._loop = false;
    this._yoyo = false;
    this._playing = false;
    this._elapsed = 0;
    this._completeCbs.length = 0;
    this._valueType = "number";
    this._onReturnLeg = false;
  }

  // ─ Private helpers ──────────────────────────────────────────────────────

  /**
   * Detect the value type of the input and cache it.
   * Used to dispatch to the correct interpolation path.
   *
   * @internal
   */
  private _detectValueType(val: TweenableValue): void {
    if (typeof val === "number") {
      this._valueType = "number";
    } else if ("z" in val) {
      // Has z → Vec3
      this._valueType = "vec3";
    } else if ("r" in val && "a" in val) {
      // Has r, g, b, a → Color
      this._valueType = "color";
    } else if ("x" in val) {
      // Has x → Vec2
      this._valueType = "vec2";
    } else {
      this._valueType = "number";
    }
  }

  /**
   * Interpolate from `_from` to `_to` by the eased factor and update `_value`.
   * Dispatches to the correct interpolation path based on `_valueType`.
   *
   * **Mutation:**
   * The returned object reference is stable; its properties are mutated each frame.
   * Do not store references to individual properties.
   *
   * @internal
   */
  private _updateValue(easedT: number): void {
    const from = this._from;
    const to = this._to;

    switch (this._valueType) {
      case "number": {
        this._value = lerp(from as number, to as number, easedT); // boundary: the value type selects which member of TweenableValue from and to hold
        break;
      }
      case "vec2": {
        const fromVec2 = from as { x: number; y: number }; // boundary: the value type selects which member of TweenableValue from and to hold
        const toVec2 = to as { x: number; y: number }; // boundary: the value type selects which member of TweenableValue from and to hold
        this._vec2Scratch.x = lerp(fromVec2.x, toVec2.x, easedT);
        this._vec2Scratch.y = lerp(fromVec2.y, toVec2.y, easedT);
        this._value = this._vec2Scratch;
        break;
      }
      case "vec3": {
        const fromVec3 = from as { x: number; y: number; z: number }; // boundary: the value type selects which member of TweenableValue from and to hold
        const toVec3 = to as { x: number; y: number; z: number }; // boundary: the value type selects which member of TweenableValue from and to hold
        this._vec3Scratch.x = lerp(fromVec3.x, toVec3.x, easedT);
        this._vec3Scratch.y = lerp(fromVec3.y, toVec3.y, easedT);
        this._vec3Scratch.z = lerp(fromVec3.z, toVec3.z, easedT);
        this._value = this._vec3Scratch;
        break;
      }
      case "color": {
        const fromColor = from as { r: number; g: number; b: number; a: number }; // boundary: the value type selects which member of TweenableValue from and to hold
        const toColor = to as { r: number; g: number; b: number; a: number }; // boundary: the value type selects which member of TweenableValue from and to hold
        this._colorScratch.r = lerp(fromColor.r, toColor.r, easedT);
        this._colorScratch.g = lerp(fromColor.g, toColor.g, easedT);
        this._colorScratch.b = lerp(fromColor.b, toColor.b, easedT);
        this._colorScratch.a = lerp(fromColor.a, toColor.a, easedT);
        this._value = this._colorScratch;
        break;
      }
    }
  }
}

// ── TweenPool ────────────────────────────────────────────────────────────────

/**
 * A fixed-size object pool of {@link TweenSlot} objects.
 *
 * Pre-allocates a fixed number of reusable tween slots to enable
 * zero-allocation animation playback. Supports claiming slots for active
 * tweens and releasing them when no longer needed.
 *
 * @example
 * ```typescript
 * const pool = new TweenPool(256); // 256 slots
 * const slot = pool.claim();
 * slot.play({ from: 0, to: 100 });
 * slot.tick(0.016); // advance by 16ms
 * console.log(slot.value); // Interpolated value
 * pool.release(slot);
 * ```
 *
 * @since 1.0.0
 */
export class TweenPool {
  private _slots: TweenSlot[] = [];
  private _available: TweenSlot[] = [];
  private _active: Set<TweenSlot> = new Set();
  /** Slot objects keyed by themselves, so release can accept a retyped handle. */
  private readonly _known = new Map<object, TweenSlot>();
  /** Pre-allocated buffer for zero-alloc tick iteration. @since 1.0.0 */
  private _tickBuffer: TweenSlot[];
  /** Resolved growth policy for this pool instance. @internal */
  private readonly _policy: ResolvedTweenPoolPolicy;
  /** Optional structured logger for capacity warnings. @internal */
  private readonly _logger: IGwenLogger | undefined;

  /**
   * Create a new TweenPool with a fixed initial capacity and optional growth policy.
   *
   * @param size - Number of pre-allocated slots (default: 256)
   * @param policy - Growth / exhaustion policy (default: `{ onExhausted: 'grow' }`)
   * @param logger - Optional {@link IGwenLogger} for capacity warnings and debug output
   * @throws {GwenConfigError} If `size` is less than 1
   * @since 1.0.0
   */
  constructor(size: number = 256, policy?: TweenPoolPolicy, logger?: IGwenLogger) {
    if (size < 1) {
      throw new GwenConfigError("tweenPoolSize", size, {
        hint: "TweenPool size must be >= 1. Use at least 1 slot.",
      });
    }

    this._policy = {
      onExhausted: policy?.onExhausted ?? DEFAULT_POLICY.onExhausted,
      growthFactor: policy?.growthFactor ?? DEFAULT_POLICY.growthFactor,
      maxSize: policy?.maxSize ?? DEFAULT_POLICY.maxSize,
      warnAt: policy?.warnAt ?? DEFAULT_POLICY.warnAt,
    };
    this._logger = logger;

    // Pre-allocate all slots
    for (let i = 0; i < size; i++) {
      const slot = new TweenSlot();
      this._slots.push(slot);
      this._available.push(slot);
      this._known.set(slot, slot);
    }

    // Pre-allocate tick buffer for zero-alloc iteration
    this._tickBuffer = Array.from({ length: size }) as TweenSlot[]; // boundary: the buffer holds no slot until tick() fills it
  }

  /**
   * Claim an available slot from the pool.
   *
   * The slot is removed from the available pool and marked as active.
   * Exhaustion behaviour is governed by the {@link TweenPoolPolicy} passed
   * to the constructor:
   * - `'grow'`  — the pool expands automatically; throws `CORE:TWEEN_POOL_EXHAUSTED`
   *               only when `maxSize` is already reached.
   * - `'throw'` — throws `CORE:TWEEN_POOL_EXHAUSTED` immediately when exhausted.
   * - `'drop'`  — returns `null`; the caller is responsible for handling it.
   *
   * When active usage reaches the `warnAt` fraction of total capacity a
   * `debug` log is emitted via the injected {@link IGwenLogger}.
   *
   * @param options - Tween configuration
   * @returns A configured {@link TweenHandle} ready to use, or `null` when
   *   policy is `'drop'` and the pool is exhausted.
   * @throws {GwenError} `CORE:TWEEN_POOL_EXHAUSTED` when policy is `'throw'` and the pool is
   *   exhausted, or when policy is `'grow'` but `maxSize` has been reached.
   * @since 1.0.0
   */
  claim<T extends TweenableValue>(
    options: TweenOptions<T>,
    gate: TweenGate | null = null,
  ): TweenHandle<T> | null {
    if (this._available.length === 0) {
      switch (this._policy.onExhausted) {
        case "grow": {
          this._grow();
          if (this._available.length === 0) {
            // maxSize reached and still exhausted — escalate to error
            throw new GwenError(
              CoreErrorCodes.TWEEN_POOL_EXHAUSTED,
              `Tween pool is exhausted: ${String(this._slots.length)} slots in use.`,
              {
                composable: "useTween",
                hint: __GWEN_DEV__
                  ? "Increase tweenPoolSize or set maxSize to Infinity."
                  : undefined,
              },
            );
          }
          break;
        }
        case "throw": {
          throw new GwenError(
            CoreErrorCodes.TWEEN_POOL_EXHAUSTED,
            `Tween pool is exhausted: ${String(this._slots.length)} slots in use.`,
            {
              composable: "useTween",
              hint: __GWEN_DEV__ ? "Increase tweenPoolSize or set maxSize to Infinity." : undefined,
            },
          );
        }
        case "drop": {
          return null;
        }
      }
    }

    const slot = popUnchecked(this._available);
    slot._configure(options);
    slot._gate = gate;
    this._active.add(slot);

    // Emit a debug warning when approaching capacity (warnAt threshold)
    const used = this._active.size;
    const capacity = this._slots.length;
    if (this._logger && used >= Math.ceil(capacity * this._policy.warnAt)) {
      this._logger.debug("[TweenPool] Approaching capacity", { used, capacity });
    }

    const handle: TweenHandle<TweenableValue> = slot;
    return handle as TweenHandle<T>; // boundary: the pool stores TweenSlot, a TweenHandle<TweenableValue> that has erased T, and claim<T> hands the caller a TweenHandle<T> of the options type
  }

  /**
   * Release an active slot back to the pool.
   * The slot is reset to a clean state and returned to the available pool.
   *
   * @param slot - The slot to release
   * @since 1.0.0
   */
  release<T extends TweenableValue>(slot: TweenHandle<T>): void {
    const stored = this._known.get(slot);
    if (stored === undefined || !this._active.has(stored)) return;
    this._active.delete(stored);
    stored._reset();
    this._available.push(stored);
  }

  /**
   * Current number of active (claimed) slots.
   * Useful for monitoring pool usage.
   *
   * @readonly
   * @since 1.0.0
   */
  get activeCount(): number {
    return this._active.size;
  }

  /**
   * Grow the pool by allocating additional {@link TweenSlot} objects.
   *
   * Computes the new size as:
   * ```
   * newSize = Math.min(Math.ceil(currentSize * growthFactor), maxSize)
   * ```
   * New slots are appended to `_slots` and `_available`. The `_tickBuffer`
   * is resized to match. If `newSize === currentSize` (already at `maxSize`)
   * this is a no-op.
   *
   * @internal
   */
  private _grow(): void {
    const currentSize = this._slots.length;
    const newSize = Math.min(
      Math.ceil(currentSize * this._policy.growthFactor),
      this._policy.maxSize,
    );
    const addCount = newSize - currentSize;

    if (addCount <= 0) {
      // Already at maxSize — cannot grow further
      return;
    }

    for (let i = 0; i < addCount; i++) {
      const slot = new TweenSlot();
      this._slots.push(slot);
      this._available.push(slot);
      this._known.set(slot, slot);
    }

    // Resize tick buffer to cover the new capacity
    this._tickBuffer = Array.from({ length: newSize }) as TweenSlot[]; // boundary: the buffer holds no slot until tick() fills it

    this._logger?.warn("[TweenPool] Pool exhausted, growing …", {
      from: currentSize,
      to: newSize,
    });
  }

  /**
   * Advance all active slots by `dt`.
   * Called automatically by {@link TweenManager.tick} each frame.
   *
   * **Zero-Allocation:**
   * Uses a pre-allocated buffer — no heap allocation per frame.
   * Copies active slots into the buffer, then iterates the buffer.
   * This allows onComplete callbacks to safely call release() without
   * corrupting Set iteration.
   *
   * @param dt - Time delta in seconds
   * @param unscaled - Real time delta, for the tweens of a real-time scope
   * @internal
   */
  tick(dt: number, unscaled: number = dt): void {
    // Copy active slots into pre-allocated buffer, then iterate buffer.
    // This allows onComplete callbacks to safely call release() without
    // corrupting Set iteration.
    let count = 0;
    for (const slot of this._active) {
      this._tickBuffer[count++] = slot;
    }
    for (let i = 0; i < count; i++) {
      const slot = uncheckedAt(this._tickBuffer, i);
      const gate = slot._gate;
      if (gate === null) slot.tick(dt);
      else if (!gate.paused) slot.tick(gate.realTime ? unscaled : dt);
    }
  }
}
