export type { EngineErrorBus } from "@gwenjs/schema";

import type { WasmBridgeImpl } from "../../bridge/wasm-bridge";

declare module "@gwenjs/schema" {
  interface GwenEngineServices {
    /** Per-engine WASM bridge. Retrieve via `engine.tryInject("wasm:bridge")`. @internal */
    "wasm:bridge": WasmBridgeImpl;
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
