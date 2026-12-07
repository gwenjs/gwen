import type { Physics3DWasmBridge } from "../../src/plugin/bridge";
import { fullBridge } from "./full-bridge";

/** True when `value` is the full bridge with `physics3d_add_body` removed. */
function withoutAddBody(
  value: Partial<typeof fullBridge>,
): value is Omit<typeof fullBridge, "physics3d_add_body"> {
  return !Object.prototype.hasOwnProperty.call(value, "physics3d_add_body");
}

/** The full bridge without `physics3d_add_body`, so a mock that omits it stays local. */
function setupExports(): Omit<typeof fullBridge, "physics3d_add_body"> {
  const copy: Partial<typeof fullBridge> = { ...fullBridge };
  delete copy.physics3d_add_body;
  if (!withoutAddBody(copy)) throw new Error("physics3d_add_body stayed on the setup bridge");
  return copy;
}

const SETUP_EXPORTS = setupExports();

/**
 * Fills every export except `physics3d_add_body` with a typed no-op.
 * A mock that already defines one keeps its own. `physics3d_add_body` is never added.
 */
export function withSetupExports<T extends object>(
  bridge: T,
): T & Omit<Physics3DWasmBridge, "physics3d_add_body"> {
  return {
    ...SETUP_EXPORTS,
    ...bridge,
  };
}
