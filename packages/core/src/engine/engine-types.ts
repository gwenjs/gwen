/**
 * @file Engine public type contracts.
 *
 * Includes `checkPluginApiVersion`, which throws {@link GwenWasmAbiError}
 * `CORE:WASM_MODULE_ABI_MISMATCH` when the export is absent, not a function,
 * or differs from `GWEN_PLUGIN_API_VERSION`.
 */

import { GwenWasmAbiError } from "./engine-errors.js";
import { GWEN_PLUGIN_API_VERSION } from "./types/plugin-api";
import "./types/services";

// Re-export plugin-related types from @gwenjs/schema so plugin authors can import them from a single source.
export type { GwenPlugin, PluginErrorContext } from "@gwenjs/schema";
export type { GwenProvides } from "@gwenjs/schema";

// ─── WASM module types ────────────────────────────────────────────

export type { GwenWasmModules, WasmModuleHandle, WasmModuleOptions } from "./types/wasm-module";
export { GWEN_PLUGIN_API_VERSION } from "./types/plugin-api";

/**
 * Rejects a plugin instance whose ABI export differs from {@link GWEN_PLUGIN_API_VERSION}.
 *
 * Comparison is strict equality. An absent export, a non-function, or a
 * non-number is `actual: null`. There is no warn or ignore path.
 *
 * @param exports - Instantiated module exports
 * @param moduleName - Name passed to `loadWasmModule`
 * @throws {GwenWasmAbiError} `CORE:WASM_MODULE_ABI_MISMATCH`
 */
export function checkPluginApiVersion(
  exports: WebAssembly.Exports,
  moduleName: string,
  composable = "checkPluginApiVersion",
): void {
  const versionFn = exports["gwen_plugin_api_version"];
  let actual: number | null = null;
  if (typeof versionFn === "function") {
    const returned: unknown = Reflect.apply(versionFn, undefined, []);
    if (typeof returned === "number") actual = returned;
  }
  if (actual === GWEN_PLUGIN_API_VERSION) return;
  throw new GwenWasmAbiError(moduleName, GWEN_PLUGIN_API_VERSION, actual, composable);
}

export type {
  EngineStateChangePayload,
  GwenEngineState,
  GwenEngineStateChangeReason,
} from "@gwenjs/schema";

// ─── Internal bridge interfaces ─────────────────────────────────────────────

export type { PlacementBridge } from "./types/placement";

// ─── Public interfaces ──────────────────────────────────────────────────────

export type { EngineErrorBus } from "./types/error-bus";
export type { GwenEngineOptions } from "./types/options";
export type { EngineCapacity, EngineFrame, EngineFrameInternal } from "./types/frame";
export type { EngineFramePhaseMs, EngineStats } from "./types/frame";
export type { GwenEngine } from "./types/engine";
