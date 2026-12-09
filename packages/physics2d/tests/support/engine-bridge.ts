import type { GwenEngine } from "@gwenjs/core";
import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";

import { Physics2DPlugin } from "../../src/index";
import type { Physics2DAPI } from "../../src/types";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";

/** True when `value` is the physics2d service setup provides. */
function isPhysicsApi(value: unknown): value is Physics2DAPI {
  return typeof value === "object" && value !== null && "addRigidBody" in value;
}

/**
 * One physics2d plugin on a fake engine whose `wasm:bridge` reaches the table through
 * `engine()` only. `useTable()` swaps the table. `release()` frees the engine context.
 */
export function engineWithTable(first: Partial<Physics2DWasmBridge>) {
  let table = first;
  const memory = new WebAssembly.Memory({ initial: 1 });
  const bridge = { variant: "physics2d", engine: () => table, getLinearMemory: () => memory };
  const services = new Map<string, unknown>();
  const members = {
    logger: undefined,
    isAlive: () => true,
    provide(name: string, value: unknown) {
      services.set(name, value);
    },
    disposables: { add() {} },
    tryInject: (name: string) => (name === "wasm:bridge" ? bridge : undefined),
    hooks: { hook: () => () => undefined, callHook: () => undefined },
  };
  const engine = members as GwenEngine; // boundary: a fake lists only the engine members its path reads
  setActiveEngine(engine);
  const plugin = Physics2DPlugin();
  return {
    useTable(next: Partial<Physics2DWasmBridge>): void {
      table = next;
    },
    setup(): Physics2DAPI {
      plugin.setup(engine);
      const api = services.get("physics2d");
      if (!isPhysicsApi(api)) throw new Error("physics2d service missing");
      return api;
    },
    release(): void {
      clearActiveEngine();
    },
  };
}
