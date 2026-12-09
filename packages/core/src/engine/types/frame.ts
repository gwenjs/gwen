import type { TransformPair2D } from "../transform-pair.js";

/**
 * Interpolation state for the display frame currently running.
 * The same object is returned for the life of the engine.
 */
export interface EngineFrame {
  /** Value passed to the latest `engine:render`. `1` before the first render. */
  readonly alpha: number;
  /** `true` after `start()` or `startExternal()` captured `physicsHz > 0`. */
  readonly fixedStep: boolean;
  /**
   * Fixed steps run in the current display frame, from 0 to `maxCatchupSteps`.
   * `1` after a variable (`physicsHz === 0`) frame.
   */
  readonly steps: number;
  /** `true` only while `engine:render` handlers run. */
  readonly rendering: boolean;
}

/**
 * Internal read-only view of the loop-owned frame (adds `transforms2D`).
 * Not part of the public {@link EngineFrame}.
 * @internal
 */
export interface EngineFrameInternal extends EngineFrame {
  /**
   * History views. `null` when `physicsHz` is 0, before the fixed seed,
   * and after `stop()`.
   */
  readonly transforms2D: TransformPair2D | null;
}

/**
 * Per-phase timing for one display frame, in milliseconds.
 * Measured with `performance.now()` around each phase of `_runFrame`.
 * With `physicsHz > 0`, each field is the sum of the simulation steps in that
 * display frame. `render` is the single render pass. `total` covers the steps
 * and that pass.
 */
export interface EngineFramePhaseMs {
  /** Duration of the `engine:tick` hook. */
  tick: number;
  /** `engine:before-update`, including the physics step and kinematic sync. */
  plugins: number;
  /** Community WASM module steps. */
  wasm: number;
  /** `update_transforms` and the `engine:update` hook. */
  update: number;
  /** `engine:after-update`, plus the display frame's `engine:render` pass. */
  render: number;
  /** Duration of the `engine:afterTick` hook. */
  afterTick: number;
  /** Steps of this display frame, including its render pass. */
  total: number;
}

/**
 * Runtime statistics snapshot returned by `engine.getStats()`.
 */
export interface EngineStats {
  /** Smoothed frames per second from the raw frame duration. Ignores `timeScale`. */
  fps: number;
  /** Uncapped, unscaled frame duration in seconds. Same value as `engine.rawFrameTime`. */
  rawFrameTime: number;
  /** Last step duration in seconds, after the cap and `timeScale`. */
  deltaTime: number;
  /** Completed `_runFrame` calls. In fixed mode, one per simulation step. */
  frameCount: number;
  /** Alive entities at the time of the call. */
  entityCount: number;
  /**
   * WASM linear-memory size in bytes.
   * Omitted when the bridge has no memory.
   */
  wasmMemoryBytes?: number;
  /** Frame time budget in ms (`1000 / targetFPS`). */
  budgetMs: number;
  /**
   * Per-phase timings for the latest display frame.
   * Present only when `__GWEN_DEV__` and `engine.debug` are both true.
   */
  phaseMs?: EngineFramePhaseMs;
  /** Present only when `phaseMs` is present. `true` when `phaseMs.total` exceeds `budgetMs`. */
  overBudget?: boolean;
  /**
   * Listeners registered on `engine.hooks` at the time of the call, every hook name included.
   * Listeners the engine registers for itself (the dev introspection scene recorder, through `hookEngineListener`) are not counted.
   * `hookOnce` counts until it fires. `beforeEach` and `afterEach` spies are not counted.
   * After `deprecateHook`, a removal made through the old name lowers this count, but the
   * underlying hookable does not resolve deprecated names on removal and keeps the listener.
   */
  hookListeners: number;
  /** Installed plugin names in install order. A new array on each call. */
  plugins: readonly string[];
}

/**
 * Component-type and entity counts for one engine.
 * Not a field of {@link EngineStats}.
 */
export interface EngineCapacity {
  readonly componentTypes: { readonly used: number; readonly max: number };
  readonly entities: { readonly alive: number; readonly max: number };
}
