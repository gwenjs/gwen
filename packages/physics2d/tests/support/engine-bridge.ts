import { engineContext } from "@gwenjs/core/internal";

import { Physics2DPlugin } from "../../src/index";
import type { Physics2DAPI } from "../../src/types";
import { fakeEngine } from "./fake-engine";
import type { Physics2DTable } from "./full-bridge";

/** True when `value` is the physics2d service setup provides. */
function isPhysicsApi(value: unknown): value is Physics2DAPI {
  return typeof value === "object" && value !== null && "addRigidBody" in value;
}

/**
 * One physics2d plugin on a fake engine whose `wasm:bridge` service reaches the table through
 * `engine()` only. `setup()` runs the plugin and answers its service. `useTable()` swaps the
 * table the bridge answers. `release()` frees the engine context; call it when the test ends.
 *
 * @param first - The export table `engine()` answers at first.
 * @param variant - The variant the bridge reports. Default `"physics2d"`.
 */
export function engineWithTable(
  first: Partial<Physics2DTable>,
  variant: "light" | "physics2d" | "physics3d" = "physics2d",
) {
  let table = first;
  const memory = new WebAssembly.Memory({ initial: 1 });
  const bridge = {
    variant,
    engine: () => table,
    getLinearMemory: () => memory,
  };
  const services = new Map<string, unknown>();
  const engine = fakeEngine({
    logger: undefined,
    isAlive: () => true,
    provide(name: string, value: unknown) {
      services.set(name, value);
    },
    disposables: { add() {} },
    tryInject: (name: string) => (name === "wasm:bridge" ? bridge : undefined),
    hooks: {
      hook: () => () => undefined,
      callHook: () => undefined,
    },
  });
  engineContext.set(engine, true);
  const plugin = Physics2DPlugin();
  return {
    useTable(next: Partial<Physics2DTable>): void {
      table = next;
    },
    setup(): Physics2DAPI {
      plugin.setup(engine);
      const api = services.get("physics2d");
      if (!isPhysicsApi(api)) throw new Error("physics2d service missing");
      return api;
    },
    release(): void {
      engineContext.unset();
    },
  };
}
