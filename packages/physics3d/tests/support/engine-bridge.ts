import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";

import type { Physics3DAPI } from "../../src/index";
import { Physics3DPlugin } from "../../src/index";
import type { Physics3DWasmBridge } from "../../src/plugin/bridge";
import { fakeEngine } from "./fake-engine";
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
  const bridge = { ...wasmBridgeService(table), variant };
  const services = new Map<string, unknown>();
  const engine = fakeEngine({
    provide(name: string, value: unknown) {
      services.set(name, value);
    },
    tryInject: (name: string) => (name === "wasm:bridge" ? bridge : undefined),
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
