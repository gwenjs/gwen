export type { EngineErrorBus } from "@gwenjs/schema";

import type { WasmBridgeImpl } from "../../bridge/wasm-bridge";

declare module "@gwenjs/schema" {
  interface GwenEngineServices {
    /** Per-engine WASM bridge. Retrieve via `engine.tryInject("wasm:bridge")`. @internal */
    "wasm:bridge": WasmBridgeImpl;
  }

  /**
   * Framework plugins other plugins may name.
   */
  interface GwenPluginRegistry {
    "gwen:tween": {};
    "gwen:scene": {};
  }
}
