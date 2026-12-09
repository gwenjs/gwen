import type { Physics3DWasmBridge } from "../plugin/bridge";

/**
 * Types the WASM export table of a wasm-mode body, collider or query call.
 *
 * `bridge` is `ctx.wasmBridge`, read at the call. The same object comes back, so an export
 * keeps its receiver. A missing bridge still throws a `TypeError` at the first export read,
 * which `callPhysics3DExport` maps as before. No branch, no allocation. It is not exported
 * from the package entry.
 *
 * @param bridge - The bridge stored on the plugin context.
 * @returns The same bridge, with the `null` removed from its type. Every export is required
 *   on `Physics3DWasmBridge`, so the table needs no widening: a caller reads an export
 *   unguarded and fails at the call with a `TypeError` when a build lacks it.
 * @internal
 */
export function liveWasmBridge(bridge: Physics3DWasmBridge | null): Physics3DWasmBridge {
  return bridge as Physics3DWasmBridge; // boundary: drops the `null`: the caller reads the export unguarded, so a null bridge fails at the call, as the former `!` did
}
