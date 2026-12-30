import { type Hookable } from "hookable";
import { GwenError, type IGwenLogger } from "@gwenjs/schema";

import type { GwenRuntimeHooks } from "./runtime-hooks.js";
import { popEngine, pushEngine } from "./engine-local.js";
import { isThenable } from "../context/error-isolation.js";
import { CoreErrorCodes } from "../errors.generated.js";
import { GwenEngineStateError } from "../core/error-classes/engine-state.js";
import type { EngineFrame, EngineFramePhaseMs } from "./engine-types.js";
import type { EngineErrorPolicy } from "./engine-error-policy.js";
import type { EngineMemory } from "./engine-memory.js";
import type { EngineStateMachine } from "./engine-state.js";
import type { EngineStatsRecorder } from "./engine-stats.js";
import { FrameLimit } from "./frame-limit.js";
import { cancelScheduledFrame, scheduleFrame } from "./frame-scheduler.js";
import {
  armFixedStepState,
  commitFrameHistory,
  createFixedStepState,
  emitEngineRender,
  releaseHistoryViews,
  runFixedDisplay,
  type DisplayTiming,
  type EngineLoopBridge,
} from "./fixed-display.js";
import { recordPhaseBudget, type PhaseSample } from "./phase-budget.js";
import { setFramePhase } from "./engine-internals.js";
import { transformBridge } from "../bridge/transform-bridge.js";
import { beginPass, setPassOn } from "./dev-seam.js";
import { beginVariablePass } from "./engine-loop-pass.js";

import type { ScopeEngine } from "../context/scope.js";
import { enterFrame, leaveFrame } from "../context/scope-halt.js";

/** The frame clock. The scope timer reads it through the engine's frame meter. */
function clockNow(): number {
  return performance.now();
}

/** The phase stamps of one debug frame. A frame without debug makes none. */
type FrameTimers = Pick<PhaseSample, "t0" | "t1" | "t2" | "t3" | "t5" | "t6" | "t7" | "t8">;

function newFrameTimers(): FrameTimers {
  return { t0: performance.now(), t1: 0, t2: 0, t3: 0, t5: 0, t6: 0, t7: 0, t8: 0 };
}

/**
 * Mutable engine knobs. Read on each frame. Never copied into the loop.
 */
export interface EngineLoopConfig {
  timeScale: number;
  physicsHz: number;
  maxCatchupSteps: number;
  targetFPS: number;
  maxDeltaSeconds: number;
  debug: boolean;
  /** Live simulation holds. A loop with no hold list leaves it out: it counts as 0. */
  readonly simulationHolds?: number;
}

/** Module stepping used between `engine:before-update` and `update_transforms`. */
export interface EngineLoopModules {
  stepAll(dt: number): void;
  checkSentinels(): void;
}

export interface EngineLoopDeps {
  owner: ScopeEngine;
  config: EngineLoopConfig;
  hooks: Hookable<GwenRuntimeHooks>;
  stats: EngineStatsRecorder;
  modules: EngineLoopModules;
  bridge: EngineLoopBridge;
  memory: EngineMemory;
  policy: EngineErrorPolicy;
  state: EngineStateMachine;
  logger: IGwenLogger;
}

/**
 * Scheduled frames and `advance`. One loop per engine.
 * @internal
 */
export class EngineLoop {
  private _advancing = false;
  private _inFrame = false;
  private readonly _idle: Array<() => void> = [];
  private _rafHandle: number | ReturnType<typeof setTimeout> = 0;
  private _lastFrameTime = 0;
  private readonly _limit = new FrameLimit();
  /** @internal Read by the transform:2d and transform:3d readers. */
  readonly _fixed = createFixedStepState();
  private readonly _timing: DisplayTiming = { timed: false, t0: 0 };
  private _lastPhaseMs?: EngineFramePhaseMs;

  constructor(private readonly deps: EngineLoopDeps) {}

  /**
   * True from the first to the last line of a frame. With `physicsHz > 0` that is the whole
   * display frame: every step and the render pass. A hot swap waits for it to clear.
   */
  get inFrame(): boolean {
    return this._inFrame || this._fixed.inDisplay;
  }

  /** Resolves when the frame in flight has ended. Allocates only when called. */
  whenIdle(): Promise<void> {
    return new Promise((resolve) => void this._idle.push(resolve));
  }

  private _flushIdle(): void {
    if (this._idle.length === 0 || this.inFrame) return;
    for (const resolve of this._idle.splice(0)) resolve();
  }

  /** One display frame: fixed steps, then the render pass. */
  private async _runDisplay(rawSeconds: number): Promise<void> {
    try {
      await runFixedDisplay(
        this._fixed,
        this.deps,
        rawSeconds,
        (scaledDt, held) => this._runFrame(scaledDt, false, held),
        () => this._phaseSlot(),
        this._timing,
        () => performance.now(),
      );
    } finally {
      this._flushIdle();
      leaveFrame(this.deps.owner, false); // the display ended: a request asked in a step drains now
    }
  }

  get lastPhaseMs(): EngineFramePhaseMs | undefined {
    return this._lastPhaseMs;
  }

  /** The engine's one display-frame object. */
  get frame(): EngineFrame {
    return this._fixed.frame;
  }

  /**
   * Capture `fixedDt` and reset the shared accumulator.
   * With `physicsHz > 0`, seed the history buffers once.
   */
  armFixedStep(): void {
    armFixedStepState(this._fixed, this.deps);
  }

  /** Stamp the clock before `engine:init`, so the first raw frame includes that wait. */
  markStart(): void {
    this._lastFrameTime = performance.now();
  }

  cancel(): void {
    if (!this._rafHandle) return;
    cancelScheduledFrame(this._rafHandle);
    this._rafHandle = 0;
  }

  /** Dispose the history views. Safe when fixed step was never armed. */
  releaseHistory(): void {
    releaseHistoryViews(this._fixed);
  }

  startScheduled(): void {
    if (this.deps.config.physicsHz) {
      this.armFixedStep();

      const loop = async (now: number) => {
        if (this.deps.state.state !== "running") return;
        // A skipped picture keeps `_lastFrameTime`: the next one gets the whole time.
        if (!this._limit.draws(now, this.deps.config.targetFPS)) {
          this._rafHandle = scheduleFrame(loop);
          return;
        }

        try {
          const rawSeconds = (now - this._lastFrameTime) / 1000;
          this._lastFrameTime = now;
          this.deps.stats.recordRawFrameTime(rawSeconds);
          try {
            await this._runDisplay(rawSeconds);
          } catch (err) {
            this.deps.policy.handleFrameLoopError(err);
          }
        } finally {
          if (this.deps.state.state === "running") this._rafHandle = scheduleFrame(loop);
        }
      };
      this._rafHandle = scheduleFrame(loop);
    } else {
      const loop = async (now: number) => {
        if (this.deps.state.state !== "running") return;

        if (!this._limit.draws(now, this.deps.config.targetFPS)) {
          this._rafHandle = scheduleFrame(loop);
          return;
        }

        const rawSeconds = (now - this._lastFrameTime) / 1000;
        this.deps.stats.recordRawFrameTime(rawSeconds);
        const held = beginVariablePass(this.deps, rawSeconds);
        this._lastFrameTime = now;
        try {
          await this._runFrame(this.deps.stats.deltaTime, true, held);
        } catch (err) {
          this.deps.policy.handleFrameLoopError(err);
        } finally {
          if (this.deps.state.state === "running") this._rafHandle = scheduleFrame(loop);
        }
      };
      this._rafHandle = scheduleFrame(loop);
    }
  }

  async advance(dt: number): Promise<void> {
    if (this.deps.state.state !== "idle" && this.deps.state.state !== "running") {
      throw new GwenEngineStateError(this.deps.state.state, "advance");
    }
    if (this._advancing) {
      throw new GwenError(
        CoreErrorCodes.ADVANCE_REENTRANT,
        "advance() called re-entrantly — only one advance per frame.",
        { composable: "engine.advance" },
      );
    }
    this._advancing = true;
    this.deps.stats.recordRawFrameTime(dt);
    if (this._fixed.fixedDt > 0) {
      try {
        await this._runDisplay(dt);
      } catch (err) {
        this.deps.policy.handleFrameLoopError(err);
      } finally {
        this._advancing = false;
      }
      return;
    }
    // The real time is capped at maxDeltaSeconds to prevent spiral-of-death after tab suspension.
    const held = beginVariablePass(this.deps, dt);
    try {
      await this._runFrame(this.deps.stats.deltaTime, true, held);
    } catch (err) {
      this.deps.policy.handleFrameLoopError(err);
    } finally {
      this._advancing = false;
    }
  }

  /** One phase object for the life of the engine. Created on the first timed frame. */
  private _phaseSlot(): EngineFramePhaseMs {
    const existing = this._lastPhaseMs;
    if (existing !== undefined) return existing;
    const slot: EngineFramePhaseMs = {
      tick: 0,
      plugins: 0,
      wasm: 0,
      update: 0,
      render: 0,
      afterTick: 0,
      total: 0,
    };
    this._lastPhaseMs = slot;
    return slot;
  }

  private _settleHook(hook: string, result: unknown): unknown {
    if (!isThenable(result)) return undefined;
    return result.then(undefined, (error: unknown) => {
      this.deps.policy.reportCaught(error, hook);
    });
  }

  private _guardHook1(
    hook:
      | "engine:tick"
      | "engine:before-update"
      | "engine:update"
      | "engine:after-update"
      | "engine:afterTick",
    arg: number,
  ): unknown {
    let result: unknown;
    try {
      result = this.deps.hooks.callHook(hook, arg);
    } catch (error) {
      this.deps.policy.reportCaught(error, hook);
      return undefined;
    }
    return this._settleHook(hook, result);
  }

  /**
   * One identity check before a frame phase.
   * Returns a promise only when memory grew, so a quiet frame stays synchronous.
   * A handler that throws is an error on the bus. The frame continues.
   */
  private _onPhaseBoundary(): Promise<void> | void {
    // The rest is in another method: V8 allocates what its closures hold on each call of the method.
    if (this.deps.bridge.checkMemoryGrow()) return this._tellMemoryGrow();
  }

  private _tellMemoryGrow(): Promise<void> | void {
    const memory = this.deps.bridge.getLinearMemory();
    const byteLength = memory === null ? 0 : memory.buffer.byteLength;
    const frame = this.deps.stats.frameCount;
    this.deps.memory.noteGrowth(frame);
    let pending: Promise<unknown> | void;
    try {
      pending = this.deps.hooks.callHook("engine:memory-grow", {
        epoch: this.deps.memory.epoch,
        byteLength,
        frame,
      });
    } catch (error: unknown) {
      this._reportMemoryGrow(error, frame);
      return;
    }
    if (pending === undefined || pending === null || typeof pending.then !== "function") return;
    return pending.then(
      () => undefined,
      (error: unknown) => {
        this._reportMemoryGrow(error, frame);
      },
    );
  }

  private _reportMemoryGrow(error: unknown, frame: number): void {
    this.deps.policy.reportMemoryGrow(error, frame);
  }

  private async _runFrame(dt: number, includeRender: boolean, held: boolean): Promise<void> {
    // Phases start with this engine current. Each hook handler re-asserts it
    // before it runs. After an await, the continuation keeps this engine only
    // when no other engine has run. `finally` restores the engine found on
    // entry when this engine is still current, and never clears another engine.
    const previousEngine = pushEngine(this.deps.owner);
    const scopeSet = enterFrame(this.deps.owner);
    // Single per-frame debug read. Timers, sentinels, and the budget scan sit under it.
    const instrument = __GWEN_DEV__ && this.deps.config.debug;
    // One object, made only by a debug frame: eight timer locals would sit in every async frame.
    const timers: FrameTimers | undefined = instrument ? newFrameTimers() : undefined;
    this._inFrame = true;
    try {
      // Inside the try: a stop during an awaited frame must still reach `finally`.
      if (__GWEN_DEV__)
        beginPass(this.deps.owner, this.deps.stats.frameCount + 1, instrument, clockNow);
      // Phase 1 — engine:tick hook (fires before any plugin work)
      if (timers !== undefined) timers.t1 = performance.now();
      if (this.deps.state.isFaulted()) return;
      {
        const memoryGrow = this._onPhaseBoundary();
        if (memoryGrow !== undefined) await memoryGrow;
      }
      if (this.deps.state.isFaulted()) return;
      const tickDone = this._guardHook1("engine:tick", dt);
      if (isThenable(tickDone)) await tickDone;
      if (timers !== undefined) timers.t2 = performance.now();

      // Phase 2 — emit before-update hook (physics plugins step here)
      if (this.deps.state.isFaulted()) return;
      {
        const memoryGrow = this._onPhaseBoundary();
        if (memoryGrow !== undefined) await memoryGrow;
      }
      if (this.deps.state.isFaulted()) return;
      try {
        if (__GWEN_DEV__) setFramePhase(this.deps.owner, "engine:before-update");
        const beforeDone = this._guardHook1("engine:before-update", dt);
        if (isThenable(beforeDone)) await beforeDone;
      } finally {
        if (__GWEN_DEV__) setFramePhase(this.deps.owner, null);
      }
      if (timers !== undefined) timers.t3 = performance.now();

      // Phase 3 — community WASM modules step (Cas B: user WASM, registration order)
      if (this.deps.state.isFaulted()) return;
      {
        const memoryGrow = this._onPhaseBoundary();
        if (memoryGrow !== undefined) await memoryGrow;
      }
      if (this.deps.state.isFaulted()) return;
      if (!held) this.deps.modules.stepAll(dt);
      if (timers !== undefined) timers.t5 = performance.now();

      // Memory sentinel — dev+debug only, and only when shared memory is active.
      if (instrument) this.deps.modules.checkSentinels();

      // Phase 4 — ECS query flush + transform propagation
      if (this.deps.state.isFaulted()) return;
      {
        const memoryGrow = this._onPhaseBoundary();
        if (memoryGrow !== undefined) await memoryGrow;
      }
      if (this.deps.state.isFaulted()) return;
      // update_transforms() propagates local→world transforms so that
      // get_entity_world_x/y/rotation return up-to-date values in onUpdate.
      try {
        transformBridge(this.deps.bridge).updateTransforms();
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        this.deps.policy.reportCaught(err, "update_transforms", {
          message: `update_transforms failed: ${detail}`,
        });
      }
      commitFrameHistory(this._fixed, this.deps, includeRender, held);

      // Phase 5 — emit update hook
      if (this.deps.state.isFaulted()) return;
      {
        const memoryGrow = this._onPhaseBoundary();
        if (memoryGrow !== undefined) await memoryGrow;
      }
      if (this.deps.state.isFaulted()) return;
      try {
        if (__GWEN_DEV__) setFramePhase(this.deps.owner, "engine:update");
        const updateDone = this._guardHook1("engine:update", dt);
        if (isThenable(updateDone)) await updateDone;
      } finally {
        if (__GWEN_DEV__) setFramePhase(this.deps.owner, null);
      }
      if (timers !== undefined) timers.t6 = performance.now();

      // Phase 6a — emit after-update hook
      if (this.deps.state.isFaulted()) return;
      {
        const memoryGrow = this._onPhaseBoundary();
        if (memoryGrow !== undefined) await memoryGrow;
      }
      if (this.deps.state.isFaulted()) return;
      try {
        if (__GWEN_DEV__) setFramePhase(this.deps.owner, "engine:after-update");
        const afterDone = this._guardHook1("engine:after-update", dt);
        if (isThenable(afterDone)) await afterDone;
      } finally {
        if (__GWEN_DEV__) setFramePhase(this.deps.owner, null);
      }
      if (this.deps.state.isFaulted()) return;

      // Phase 6b — variable loop only. Fixed mode renders once after the steps.
      if (includeRender) {
        this._fixed.frame.steps = 1;
        this._fixed.frame.alpha = 1;
        this._fixed.frame.rendering = true;
        const renderDone = emitEngineRender(this.deps, 1);
        if (isThenable(renderDone)) await renderDone;
        this._fixed.frame.rendering = false;
      }
      if (timers !== undefined) timers.t7 = performance.now();

      // Phase 7 — update stats, then fire engine:afterTick hook
      if (this.deps.state.isFaulted()) return;
      {
        const memoryGrow = this._onPhaseBoundary();
        if (memoryGrow !== undefined) await memoryGrow;
      }
      if (this.deps.state.isFaulted()) return;
      this.deps.stats.frameCompleted();
      const afterTickDone = this._guardHook1("engine:afterTick", dt);
      if (isThenable(afterTickDone)) await afterTickDone;
      if (timers !== undefined) timers.t8 = performance.now();

      if (timers !== undefined) {
        const next = recordPhaseBudget(
          this._phaseSlot(),
          {
            sumPhases: this._fixed.sumPhases,
            displayTimed: this._timing.timed,
            displayT0: this._timing.t0,
            ...timers,
            targetFPS: this.deps.config.targetFPS,
            frame: this.deps.stats.frameCount,
          },
          this.deps.logger,
        );
        this._timing.timed = next.displayTimed;
        this._timing.t0 = next.displayT0;
      }
    } finally {
      if (__GWEN_DEV__) setPassOn(this.deps.owner, false);
      this._inFrame = false;
      this._flushIdle();
      // Inner finally clears each phase. This covers a throw between those tries.
      if (__GWEN_DEV__) setFramePhase(this.deps.owner, null);
      leaveFrame(this.deps.owner, scopeSet);
      popEngine(this.deps.owner, previousEngine);
    }
  }
}
