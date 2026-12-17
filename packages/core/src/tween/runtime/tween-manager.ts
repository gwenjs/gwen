/**
 * Per-engine singleton manager for tween animations.
 * Lifecycle managed by TweenPlugin — do not instantiate directly.
 */
import { useEngine } from "../../engine/engine-local.js";
import type { TweenGate, TweenHandle, TweenOptions, TweenableValue } from "./tween-types.js";
import { TweenPool, type TweenPoolPolicy } from "./tween-pool.js";
import type { GwenEngineBase, IGwenLogger } from "@gwenjs/schema";
import type { GwenPluginEngine } from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    /**
     * The per-engine TweenManager singleton. Provided by TweenPlugin.
     * Retrieve via `engine.inject('tween:manager')` or `getTweenManager(engine)`.
     */
    "tween:manager": TweenManager;
  }
}

export class TweenManager {
  private _pool: TweenPool;

  constructor(
    engine: GwenEngineBase,
    poolSize: number = 256,
    policy?: TweenPoolPolicy,
    logger?: IGwenLogger,
  ) {
    this._pool = new TweenPool(poolSize, policy, logger);
    // Hook registered via the scoped proxy provided by engine.use() —
    // ScopedHooksTracker tracks it and removes it on engine.stop() / unuse().
    engine.hooks.hook("engine:tick", (dt: number) => {
      this._pool.tick(dt, engine.time.realDeltaTime);
    });
  }

  claim<T extends TweenableValue>(
    options: TweenOptions<T>,
    gate: TweenGate | null = null,
  ): TweenHandle<T> | null {
    return this._pool.claim(options, gate);
  }

  release<T extends TweenableValue>(slot: TweenHandle<T>): void {
    this._pool.release(slot);
  }

  /** @internal Called by TweenPlugin via engine.disposables on engine.stop(). */
  _shutdown(): void {
    // Hooks are removed automatically by ScopedHooksTracker.
    // Placeholder for future pool cleanup logic (e.g. releasing TypedArray buffers).
  }
}

/**
 * Returns the TweenManager for the current engine via `engine.inject('tween:manager')`.
 * Requires `TweenPlugin` to be registered on the engine.
 *
 * @throws If TweenPlugin is not installed.
 */
export function getTweenManager(engine?: Pick<GwenPluginEngine, "inject">): TweenManager {
  const resolvedEngine = engine ?? useEngine();
  return resolvedEngine.inject("tween:manager");
}
