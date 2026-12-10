import type { GwenErrorBusBase, GwenErrorPayload } from "@gwenjs/schema";
import type { WasmBridgeImpl } from "../../bridge/wasm-bridge";
import type { EngineMemory } from "../engine-memory.js";

/**
 * Error bus used by the engine.
 *
 * Implemented by `createErrorBus()` in `@gwenjs/core`.
 * Core does not import kit.
 *
 * @example
 * ```typescript
 * import { createErrorBus } from '@gwenjs/core'
 * const engine = await createEngine({ errorBus: createErrorBus() })
 * ```
 */
export interface EngineErrorBus extends GwenErrorBusBase {
  /**
   * Emit a structured error event.
   * Every `on` handler runs first. A fatal event then runs every `onFatal` callback.
   * Both run synchronously inside `emit`.
   * A handler that throws is caught. The other handlers still run.
   */
  emit(event: GwenErrorPayload): void;
  /**
   * Register a listener for every event, including fatal. Runs before `onFatal`.
   * @returns Unsubscribe.
   */
  on(handler: (event: GwenErrorPayload) => void): () => void;
  /**
   * Register a callback that runs after `on` handlers when the level is `fatal`.
   * The engine does not register one that calls `stop()`.
   * @returns Unsubscribe.
   */
  onFatal(cb: () => void): () => void;
  /**
   * Install global `window.onerror` / `unhandledrejection` handlers.
   * Returns a function that removes them.
   * `createEngine()` calls this when `window` exists. `stop()` calls the result.
   */
  install?(): () => void;
}

declare module "@gwenjs/schema" {
  interface GwenEngineServices {
    /** The engine-level error bus. Inject via `engine.inject('errors')`. */
    errors: EngineErrorBus;
    /** Per-engine WASM bridge. Retrieve via `engine.tryInject("wasm:bridge")`. @internal */
    "wasm:bridge": WasmBridgeImpl;
    /** Linear-memory views. Same object as `engine.memory`. */
    memory: EngineMemory;
  }

  interface GwenProvides {
    /**
     * The per-engine TweenManager singleton. Provided by TweenPlugin.
     * Retrieve via `engine.inject('tween:manager')` or `getTweenManager(engine)`.
     */
    "tween:manager": import("../../tween/runtime/tween-manager.js").TweenManager;
  }

  /**
   * Framework plugins other plugins may name.
   */
  interface GwenPluginRegistry {
    "gwen:tween": {};
    "gwen:scene": {};
  }
}
