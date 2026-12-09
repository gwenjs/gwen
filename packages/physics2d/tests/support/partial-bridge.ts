import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";

// STUB: the test commit only. The next commit runs the name and arity checks.
export function partialBridge(exports: Partial<Physics2DWasmBridge>): Physics2DWasmBridge {
  return exports as Physics2DWasmBridge; // boundary: stub
}
