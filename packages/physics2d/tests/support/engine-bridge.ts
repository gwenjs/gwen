import type { GwenEngine } from "#gwen/core";
import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";

import { Physics2DPlugin } from "../../src/index";
import type { Physics2DAPI } from "../../src/types/index";
import { PHYSICS2D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import { fakeBridge, fakeTable } from "./fake-table";

/** True when `value` is the physics2d service setup provides. */
function isPhysicsApi(value: unknown): value is Physics2DAPI {
  return typeof value === "object" && value !== null && "addRigidBody" in value;
}

/** The exports `exports` does not hold as a function: the ones a table declares absent. */
function absentFrom(exports: Partial<Physics2DWasmBridge>) {
  return PHYSICS2D_WASM_EXPORTS.filter((name) => typeof Reflect.get(exports, name) !== "function");
}

/**
 * One physics2d plugin on a fake engine whose `wasm:bridge` reaches the table through
 * `engine()` only. The table is built by `fakeTable`: it throws on an invented export or too many
 * parameters, and each export `first` does not hold is declared absent. `useTable()` swaps the
 * table through the same path. `release()` frees the engine context.
 */
export function engineWithTable(first: Partial<Physics2DWasmBridge>) {
  const build = (exports: Partial<Physics2DWasmBridge>) =>
    fakeTable(exports, { absent: absentFrom(exports) });
  const bridge = fakeBridge(build(first));
  const services = new Map<string, unknown>();
  const members = {
    logger: undefined,
    isAlive: () => true,
    provide(name: string, value: unknown) {
      services.set(name, value);
    },
    disposables: { add() {} },
    tryInject: bridge.tryInject,
    hooks: { hook: () => () => undefined, callHook: () => undefined },
  };
  const engine = members as GwenEngine; // boundary: a fake lists only the engine members its path reads
  setActiveEngine(engine);
  const plugin = Physics2DPlugin();
  return {
    useTable(next: Partial<Physics2DWasmBridge>): void {
      bridge.useTable(build(next));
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
