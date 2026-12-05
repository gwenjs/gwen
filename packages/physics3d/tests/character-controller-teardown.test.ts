/**
 * A character controller handle kept after the physics3d plugin teardown. The plugin context
 * is disposed (no bridge, no body), so a later `move()` must neither throw nor reach the bridge
 * of the disposed world. The fake bridge records each `physics3d_character_controller_move`
 * call in a plain array.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createEntityId } from "@gwenjs/core";
import { engineContext } from "@gwenjs/core/internal";

import { Physics3DPlugin, type Physics3DAPI } from "../src/index";
import type { Physics3DBridgeRuntime } from "../src/plugin/bridge";
import { fakeEngine } from "./support/fake-engine";
import { partialBridge } from "./support/partial-bridge";

afterEach(() => {
  engineContext.unset();
});

function isPhysicsApi(value: unknown): value is Physics3DAPI {
  return (
    typeof value === "object" &&
    value !== null &&
    "createBody" in value &&
    "addCharacterController" in value
  );
}

/**
 * One `Physics3DPlugin` on a fake engine whose bridge lists the exports this path calls.
 * `moves` receives each `physics3d_character_controller_move` argument list.
 */
function openPhysicsPlugin(moves: number[][]) {
  const bridge = partialBridge({
    physics3d_init: () => undefined,
    physics3d_step: () => undefined,
    physics3d_add_body: () => true,
    physics3d_remove_body: () => true,
    physics3d_get_cc_sab_ptr: () => 0,
    physics3d_add_character_controller: () => 0,
    physics3d_character_controller_move: (entityIndex, vx, vy, vz, dt) => {
      moves.push([entityIndex, vx, vy, vz, dt]);
    },
    physics3d_remove_character_controller: () => undefined,
  });
  const memory = new WebAssembly.Memory({ initial: 1 });
  const runtime: Physics3DBridgeRuntime = {
    variant: "physics3d",
    getPhysicsBridge: () => bridge,
    getLinearMemory: () => memory,
    getEntityGeneration: () => 0,
  };
  const services = new Map<string, unknown>();
  const engine = fakeEngine({
    provide(name: string, value: unknown) {
      services.set(name, value);
    },
    tryInject: (name: string) => (name === "wasm:bridge" ? runtime : undefined),
    hooks: {
      hook: () => () => undefined,
      callHook: () => undefined,
    },
    isAlive: () => true,
    disposables: { add() {} },
  });
  engineContext.set(engine, true);
  const plugin = Physics3DPlugin();
  let installed = false;
  const setup = (): Physics3DAPI => {
    plugin.setup(engine);
    installed = true;
    const api = services.get("physics3d");
    if (!isPhysicsApi(api)) throw new Error("physics3d service missing");
    return api;
  };
  const teardown = (): void => {
    if (!installed) return;
    installed = false;
    const run = plugin.teardown;
    if (run === undefined) throw new Error("physics3d teardown missing");
    run();
  };
  return { setup, teardown };
}

describe("a character controller after the physics3d plugin teardown", () => {
  it("a kept handle's move applies that call's translation and never reaches the disposed bridge", () => {
    const moves: number[][] = [];
    const session = openPhysicsPlugin(moves);
    const entity = createEntityId(10, 0);
    try {
      const api = session.setup();
      api.createBody(entity);
      const handle = api.addCharacterController(entity);
      handle.move({ x: 2, y: 0, z: 0 }, 0.5);
      session.teardown();
      handle.move({ x: 4, y: 0, z: 0 }, 0.5);
      expect(handle.lastTranslation).toEqual({ x: 2, y: 0, z: 0 });
      expect(moves).toEqual([[10, 2, 0, 0, 0.5]]);
    } finally {
      session.teardown();
    }
  });
});
