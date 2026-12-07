/**
 * The frame drain requires `physics3d_take_disabled_slots`. The export is present at
 * setup, then removed from the live record. A frame throws a TypeError that names it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { engineContext } from "@gwenjs/core/internal";

import type { Physics3DBridgeRuntime, Physics3DWasmBridge } from "../src/plugin/bridge";
import { Physics3DPlugin } from "../src/index";
import { fakeEngine } from "./support/fake-engine";
import { partialBridge } from "./support/partial-bridge";
import { withSetupExports } from "./support/complete-bridge";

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

/** One wasm-mode plugin. The live `record` is the bridge setup already checked. */
function startPlugin() {
  const record: Partial<Physics3DWasmBridge> = {
    ...withSetupExports({}),
    physics3d_init: () => undefined,
    physics3d_step: () => undefined,
    physics3d_add_body: () => true,
    physics3d_get_cc_sab_ptr: () => 0,
  };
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
    record,
    setup: () => {
      plugin.setup(engine);
    },
    frame: () => {
      hookMap.get("engine:before-update")?.(1 / 60);
    },
  };
}

describe("required setup exports", () => {
  it("a frame on a bridge without physics3d_take_disabled_slots throws a TypeError naming it", () => {
    const started = startPlugin();
    started.setup();
    delete started.record.physics3d_take_disabled_slots;
    const err = caught(() => started.frame());
    expect(err).toBeInstanceOf(TypeError);
    expect(err instanceof TypeError ? err.message : "").toContain("physics3d_take_disabled_slots");
  });
});
