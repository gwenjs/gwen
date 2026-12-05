import type { Physics3DWasmBridge } from "../../src/plugin/bridge";

/**
 * A fake physics3d bridge that lists only the exports the path under test reaches.
 *
 * Every export is required on `Physics3DWasmBridge`, as on the real glue, so a literal that
 * lists a few of them does not compile. A real build never lacks an export; this helper is the
 * one place where a test says "this bridge has only these". An unguarded call to an export it
 * left out throws a `TypeError`; a caller in `src` that still reads it with `?.` skips it.
 *
 * @param exports - The exports the fake provides.
 * @returns The same object, typed as the full bridge.
 */
export function partialBridge(exports: Partial<Physics3DWasmBridge>): Physics3DWasmBridge {
  return exports as Physics3DWasmBridge; // boundary: a fake lists only the exports its path reaches; an export it omits throws a TypeError at the call
}
