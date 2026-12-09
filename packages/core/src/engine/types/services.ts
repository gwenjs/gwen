import type { WasmBridgeImpl } from "../wasm-bridge";
import type { EngineMemory } from "../engine-memory.js";
import type { EngineErrorBus } from "./error-bus";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    /** The engine-level error bus. Inject via `engine.inject('errors')`. */
    errors: EngineErrorBus;
    /**
     * The per-engine TweenManager singleton. Provided by TweenPlugin.
     * Retrieve via `engine.inject('tween:manager')` or `getTweenManager(engine)`.
     */
    "tween:manager": import("../../tween/runtime/tween-manager.js").TweenManager;
    /** Per-engine WASM bridge. Retrieve via `engine.tryInject("wasm:bridge")`. @internal */
    "wasm:bridge": WasmBridgeImpl;
    /** Linear-memory views. Same object as `engine.memory`. */
    memory: EngineMemory;
  }

  /**
   * Framework plugins other plugins may name.
   */
  interface GwenPluginRegistry {
    "gwen:tween": {};
    "gwen:scene": {};
  }
}
