/**
 * A pause and the local simulation of a character controller: the bridge lacks
 * `physics3d_add_body`, so the plugin moves the body itself. `move(v, 0)` does nothing.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createEntityId } from "#gwen/core";
import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";

import { Physics3DPlugin, type Physics3DAPI } from "../src/index";
import { withSetupExports } from "./support/complete-bridge";
import { fakeEngine } from "./support/fake-engine";
import { partialBridge } from "./support/partial-bridge";
import { wasmBridgeService } from "./support/wasm-bridge";

afterEach(() => {
  clearActiveEngine();
});

function isPhysicsApi(value: unknown): value is Physics3DAPI {
  return typeof value === "object" && value !== null && "addCharacterController" in value;
}

/** One `Physics3DPlugin` in local mode, on its own fake engine. */
function openLocal() {
  const bridge = partialBridge({
    ...withSetupExports({}),
    physics3d_init: () => undefined,
    physics3d_step: () => undefined,
  });
  const runtime = wasmBridgeService(bridge, { memory: new WebAssembly.Memory({ initial: 1 }) });
  const services = new Map<string, unknown>();
  const engine = fakeEngine({
    provide(name: string, value: unknown) {
      services.set(name, value);
    },
    tryInject: (name: string) => (name === "wasm:bridge" ? runtime : undefined),
    hooks: { hook: () => () => undefined, callHook: () => undefined },
    isAlive: () => true,
    disposables: { add() {} },
  });
  const plugin = Physics3DPlugin();
  setActiveEngine(engine);
  plugin.setup(engine);
  const api = services.get("physics3d");
  if (!isPhysicsApi(api)) throw new Error("physics3d service missing");
  const close = () => {
    setActiveEngine(engine);
    plugin.teardown?.();
  };
  return { api, close };
}

describe("a pause and the local simulation", () => {
  it("dt 0 keeps lastTranslation in the local simulation", () => {
    const { api, close } = openLocal();
    try {
      const entity = createEntityId(14, 0);
      api.createBody(entity);
      const handle = api.addCharacterController(entity);
      handle.move({ x: 2, y: 0, z: 0 }, 0.5);
      handle.move({ x: 4, y: 0, z: 0 }, 0);
      expect(handle.lastTranslation).toEqual({ x: 1, y: 0, z: 0 });
      expect(api.getBodyState(entity)?.position).toEqual({ x: 1, y: 0, z: 0 });
    } finally {
      close();
    }
  });
});
