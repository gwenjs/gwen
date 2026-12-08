import { engineContext } from "@gwenjs/core/internal";

import type { Physics3DAPI } from "../../src/index";
import { Physics3DPlugin } from "../../src/index";
import type { Physics3DWasmBridge } from "../../src/plugin/bridge";
import { fakeEngine } from "./fake-engine";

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
  const memory = new WebAssembly.Memory({ initial: 1 });
  const bridge = {
    variant,
    engine: () => table,
    getLinearMemory: () => memory,
    allocSharedBuffer: () => 0,
    freeSharedBuffer: () => {},
  };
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
  engineContext.set(engine, true);
  const plugin = Physics3DPlugin();
  return {
    setup: () => {
      plugin.setup(engine);
      const api = services.get("physics3d");
      if (!isPhysicsApi(api)) throw new Error("physics3d service missing");
      return api;
    },
    release: () => engineContext.unset(),
  };
}
