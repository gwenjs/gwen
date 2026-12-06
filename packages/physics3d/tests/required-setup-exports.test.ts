/**
 * Setup and the frame drain require three exports the real physics3d glue always has.
 * A bridge that omits one throws a TypeError that names it. The path with all three
 * stays covered by wasm-backend.test.ts.
 */
import { afterEach, describe, expect, it } from "vitest";
import { engineContext } from "@gwenjs/core/internal";

import type { Physics3DBridgeRuntime, Physics3DWasmBridge } from "../src/plugin/bridge";
import { Physics3DPlugin } from "../src/index";
import { fakeEngine } from "./support/fake-engine";
import { partialBridge } from "./support/partial-bridge";

afterEach(() => {
  engineContext.unset();
});

/** The error a call raised, or `undefined` when it returned. */
function caught(run: () => void): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

/** The exports a physics3d plugin needs before the three this file makes required. */
const BASE_EXPORTS: Partial<Physics3DWasmBridge> = {
  physics3d_init: () => undefined,
  physics3d_step: () => undefined,
  physics3d_add_body: () => true,
  physics3d_get_cc_sab_ptr: () => 0,
  physics3d_set_quality: () => undefined,
  physics3d_set_event_coalescing: () => undefined,
  physics3d_take_disabled_slots: () => new Uint32Array(),
};

/** One plugin whose bridge lists `BASE_EXPORTS` minus `missing`. */
function startPlugin(missing: keyof Physics3DWasmBridge) {
  const record: Partial<Physics3DWasmBridge> = { ...BASE_EXPORTS };
  delete record[missing];
  const bridge = partialBridge(record);
  const memory = new WebAssembly.Memory({ initial: 1 });
  const runtime: Physics3DBridgeRuntime = {
    variant: "physics3d",
    getPhysicsBridge: () => bridge,
    getLinearMemory: () => memory,
    allocSharedBuffer: () => 0,
    freeSharedBuffer: () => {},
    getEntityGeneration: () => 0,
  };
  const hookMap = new Map<string, (dt?: number) => void>();
  const engine = fakeEngine({
    provide() {},
    tryInject: (name: string) => (name === "wasm:bridge" ? runtime : undefined),
    hooks: {
      hook: (name: string, callback: (dt?: number) => void) => {
        hookMap.set(name, callback);
        return () => undefined;
      },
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
    },
    frame: () => {
      hookMap.get("engine:before-update")?.(1 / 60);
    },
  };
}

describe("required setup exports", () => {
  it("setup on a bridge without physics3d_set_quality throws a TypeError naming it", () => {
    const err = caught(() => startPlugin("physics3d_set_quality").setup());
    expect(err).toBeInstanceOf(TypeError);
    expect(err instanceof TypeError ? err.message : "").toContain("physics3d_set_quality");
  });

  it("setup on a bridge without physics3d_set_event_coalescing throws a TypeError naming it", () => {
    const err = caught(() => startPlugin("physics3d_set_event_coalescing").setup());
    expect(err).toBeInstanceOf(TypeError);
    expect(err instanceof TypeError ? err.message : "").toContain("physics3d_set_event_coalescing");
  });

  it("a frame on a bridge without physics3d_take_disabled_slots throws a TypeError naming it", () => {
    const started = startPlugin("physics3d_take_disabled_slots");
    started.setup();
    const err = caught(() => started.frame());
    expect(err).toBeInstanceOf(TypeError);
    expect(err instanceof TypeError ? err.message : "").toContain("physics3d_take_disabled_slots");
  });
});
