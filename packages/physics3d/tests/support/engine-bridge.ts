import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";

import type { Physics3DAPI } from "../../src/index";
import { Physics3DPlugin } from "../../src/index";
import type { Physics3DWasmBridge } from "../../src/plugin/bridge";
import { fakeEngine } from "./fake-engine";
import { nameArityFaults } from "./fake-table";
import { wasmBridgeService } from "./wasm-bridge";

/** True when `value` is the physics3d service setup provides. */
function isPhysicsApi(value: unknown): value is Physics3DAPI {
  return typeof value === "object" && value !== null && "createBody" in value;
}

/**
 * One physics3d plugin on a fake engine whose `wasm:bridge` service reaches the table
 * through `engine()` only. Call `setup()` to run the plugin and read its service; call
 * `release()` when the test ends.
 *
 * @param table - The export table `engine()` answers.
 * @param variant - The variant the bridge reports. Default `"physics3d"`.
 */
export function engineWithTable(
  table: Physics3DWasmBridge,
  variant: "light" | "physics2d" | "physics3d" = "physics3d",
): { setup: () => Physics3DAPI; release: () => void } {
  /** Throws when the table has an export the build lacks or a function with too many parameters. */
  const checked = (): void => {
    const faults = nameArityFaults(table);
    if (faults.length > 0)
      throw new Error(`fake table out of line with the build:\n${faults.join("\n")}`);
  };
  checked();
  const bridge = { ...wasmBridgeService(table), variant };
  const services = new Map<string, unknown>();
  const engine = fakeEngine({
    provide(name: string, value: unknown) {
      services.set(name, value);
    },
    tryInject: (name: string) => {
      if (name !== "wasm:bridge") return undefined;
      checked();
      return bridge;
    },
    hooks: {
      hook: () => () => undefined,
      callHook: () => undefined,
    },
    isAlive: () => true,
    disposables: { add() {} },
  });
  setActiveEngine(engine);
  const plugin = Physics3DPlugin();
  return {
    setup: () => {
      plugin.setup(engine);
      const api = services.get("physics3d");
      if (!isPhysicsApi(api)) throw new Error("physics3d service missing");
      return api;
    },
    release: () => clearActiveEngine(),
  };
}
