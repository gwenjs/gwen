import type { Physics3DWasmBridge } from "../../src/plugin/bridge";
import { nameArityFaults } from "./fake-table";

/**
 * A fake physics3d bridge that lists only the exports the path under test reaches.
 *
 * Every export is required on `Physics3DWasmBridge`, as on the real glue, so a literal that
 * lists a few of them does not compile. A real build never lacks an export; this helper is the
 * one place where a test says "this bridge has only these". A call to an export it left out
 * throws a `TypeError`.
 *
 * An export the build does not have, or a function with more parameters than the build's, throws
 * at once. The exports it leaves out stay implicit.
 *
 * @param exports - The exports the fake provides.
 * @returns The same object, typed as the full bridge.
 */
export function partialBridge(exports: Partial<Physics3DWasmBridge>): Physics3DWasmBridge {
  const faults = nameArityFaults(exports);
  if (faults.length > 0)
    throw new Error(`partial bridge out of line with the build:\n${faults.join("\n")}`);
  return exports as Physics3DWasmBridge; // boundary: a fake lists only the exports its path reaches; an export it omits throws a TypeError at the call
}
