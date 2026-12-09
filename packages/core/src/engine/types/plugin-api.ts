import { GwenWasmAbiError } from "../engine-errors.js";

/** Current GWEN plugin API version. Encoded as major * 1_000_000 + minor * 1_000 + patch. */
export const GWEN_PLUGIN_API_VERSION = 2_001_000; // v2.1.0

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
