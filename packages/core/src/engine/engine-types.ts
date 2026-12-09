/**
 * @file Engine public type contracts.
 *
 * Includes `checkPluginApiVersion`, which throws {@link GwenWasmAbiError}
 * `CORE:WASM_MODULE_ABI_MISMATCH` when the export is absent, not a function,
 * or differs from `GWEN_PLUGIN_API_VERSION`.
 */

import "./types/services";

// Re-export plugin-related types from @gwenjs/schema so plugin authors can import them from a single source.
export type { GwenPlugin, PluginErrorContext } from "@gwenjs/schema";
export type { GwenProvides } from "@gwenjs/schema";
export type {
  EngineStateChangePayload,
  GwenEngineState,
  GwenEngineStateChangeReason,
} from "@gwenjs/schema";

// ─── WASM module types ────────────────────────────────────────────

export type { GwenWasmModules, WasmModuleHandle, WasmModuleOptions } from "./types/wasm-module";
export { GWEN_PLUGIN_API_VERSION, checkPluginApiVersion } from "./types/plugin-api";

// ─── Internal bridge interfaces ─────────────────────────────────────────────

export type { PlacementBridge } from "./types/placement";

// ─── Public interfaces ──────────────────────────────────────────────────────

export type { EngineErrorBus } from "./types/error-bus";
export type { GwenEngineOptions } from "./types/options";
export type { EngineCapacity, EngineFrame, EngineFrameInternal } from "./types/frame";
export type { EngineFramePhaseMs, EngineStats } from "./types/frame";
export type { GwenEngine } from "./types/engine";
