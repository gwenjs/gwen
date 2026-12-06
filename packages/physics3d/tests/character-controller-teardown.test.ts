/**
 * A character controller handle kept after the physics3d plugin teardown. The plugin context
 * is disposed (no engine, no body), so a later `move()` throws `PHYSICS3D:NOT_INITIALIZED`
 * before it writes anything: it neither reaches the bridge of the disposed world nor
 * overwrites `lastTranslation`. The fake bridge records each
 * `physics3d_character_controller_move` call in a plain array.
 */
import { afterEach, describe, expect, it } from "vitest";
import { withSetupExports } from "./support/complete-bridge";
import { createEntityId } from "@gwenjs/core";
import { engineContext } from "@gwenjs/core/internal";
import { GwenError } from "@gwenjs/schema";

import { Physics3DErrorCodes, Physics3DPlugin, type Physics3DAPI } from "../src/index";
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

/** The error a call throws, or `undefined` when it returns. */
function thrownBy(call: () => void): unknown {
  try {
    call();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

/**
 * One `Physics3DPlugin` on its own fake engine. With `local: true` the bridge lacks
 * `physics3d_add_body`, so the plugin runs its local simulation. `moves` receives each
 * `physics3d_character_controller_move` argument list.
 */
function openPhysicsPlugin(moves: number[][], opts: { readonly local?: boolean } = {}) {
  const exports = {
    ...withSetupExports({}),
    physics3d_init: () => undefined,
    physics3d_step: () => undefined,
    physics3d_get_cc_sab_ptr: () => 0,
    physics3d_add_character_controller: () => 0,
    physics3d_character_controller_move: (
      entityIndex: number,
      vx: number,
      vy: number,
      vz: number,
      dt: number,
    ) => {
      moves.push([entityIndex, vx, vy, vz, dt]);
    },
    physics3d_remove_character_controller: () => undefined,
  };
  const bridge = partialBridge(
    opts.local === true
      ? exports
      : { ...exports, physics3d_add_body: () => true, physics3d_remove_body: () => true },
  );
  const memory = new WebAssembly.Memory({ initial: 1 });
  const runtime: Physics3DBridgeRuntime = {
    variant: "physics3d",
    getPhysicsBridge: () => bridge,
    getLinearMemory: () => memory,
    allocSharedBuffer: () => 0,
    freeSharedBuffer: () => {},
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
  const plugin = Physics3DPlugin();
  let installed = 0;
  const setup = (): Physics3DAPI => {
    engineContext.set(engine, true);
    plugin.setup(engine);
    installed += 1;
    const api = services.get("physics3d");
    if (!isPhysicsApi(api)) throw new Error("physics3d service missing");
    return api;
  };
  const teardown = (): void => {
    if (installed === 0) return;
    installed -= 1;
    const run = plugin.teardown;
    if (run === undefined) throw new Error("physics3d teardown missing");
    engineContext.set(engine, true);
    run();
  };
  return { setup, teardown };
}

describe("a character controller after the physics3d plugin teardown", () => {
  it("a wasm handle's move throws PHYSICS3D:NOT_INITIALIZED and never reaches the disposed bridge", () => {
    const moves: number[][] = [];
    const session = openPhysicsPlugin(moves);
    const entity = createEntityId(10, 0);
    try {
      const api = session.setup();
      api.createBody(entity);
      const handle = api.addCharacterController(entity);
      handle.move({ x: 2, y: 0, z: 0 }, 0.5);
      session.teardown();
      const err = thrownBy(() => handle.move({ x: 4, y: 0, z: 0 }, 0.5));
      expect(err).toBeInstanceOf(GwenError);
      expect(err).toMatchObject({
        code: Physics3DErrorCodes.NOT_INITIALIZED,
        message: expect.stringContaining(
          `CharacterControllerHandle.move() for entity ${String(entity)}`,
        ),
      });
      expect(handle.lastTranslation).toEqual({ x: 1, y: 0, z: 0 });
      expect(moves).toEqual([[10, 2, 0, 0, 0.5]]);
    } finally {
      session.teardown();
    }
  });

  it("a local-mode handle's move throws PHYSICS3D:NOT_INITIALIZED and keeps lastTranslation", () => {
    const moves: number[][] = [];
    const session = openPhysicsPlugin(moves, { local: true });
    const entity = createEntityId(11, 0);
    try {
      const api = session.setup();
      expect(api.variant()).toBe("physics3d");
      api.createBody(entity);
      const handle = api.addCharacterController(entity);
      handle.move({ x: 2, y: 0, z: 0 }, 0.5);
      session.teardown();
      const err = thrownBy(() => handle.move({ x: 4, y: 0, z: 0 }, 0.5));
      expect(err).toBeInstanceOf(GwenError);
      expect(err).toMatchObject({
        code: Physics3DErrorCodes.NOT_INITIALIZED,
        message: expect.stringContaining(
          `CharacterControllerHandle.move() for entity ${String(entity)}`,
        ),
      });
      expect(handle.lastTranslation).toEqual({ x: 1, y: 0, z: 0 });
      expect(moves).toEqual([]);
    } finally {
      session.teardown();
    }
  });

  it("tearing one plugin instance down leaves the handle of another instance moving", () => {
    const movesA: number[][] = [];
    const movesB: number[][] = [];
    const sessionA = openPhysicsPlugin(movesA);
    const sessionB = openPhysicsPlugin(movesB);
    const entity = createEntityId(12, 0);
    try {
      const apiA = sessionA.setup();
      const apiB = sessionB.setup();
      apiA.createBody(entity);
      apiB.createBody(entity);
      const handleA = apiA.addCharacterController(entity);
      const handleB = apiB.addCharacterController(entity);
      sessionA.teardown();
      expect(thrownBy(() => handleA.move({ x: 4, y: 0, z: 0 }, 0.5))).toMatchObject({
        code: Physics3DErrorCodes.NOT_INITIALIZED,
      });
      handleB.move({ x: 6, y: 0, z: 0 }, 0.5);
      expect(handleB.lastTranslation).toEqual({ x: 3, y: 0, z: 0 });
      expect(movesB).toEqual([[12, 6, 0, 0, 0.5]]);
      expect(movesA).toEqual([]);
    } finally {
      sessionA.teardown();
      sessionB.teardown();
    }
  });

  it("a handle from the torn-down world still throws after the same plugin sets up again", () => {
    const moves: number[][] = [];
    const session = openPhysicsPlugin(moves);
    const entity = createEntityId(13, 0);
    try {
      const firstApi = session.setup();
      firstApi.createBody(entity);
      const staleHandle = firstApi.addCharacterController(entity);
      session.teardown();
      const secondApi = session.setup();
      secondApi.createBody(entity);
      const freshHandle = secondApi.addCharacterController(entity);
      expect(thrownBy(() => staleHandle.move({ x: 4, y: 0, z: 0 }, 0.5))).toMatchObject({
        code: Physics3DErrorCodes.NOT_INITIALIZED,
      });
      expect(moves).toEqual([]);
      freshHandle.move({ x: 6, y: 0, z: 0 }, 0.5);
      expect(freshHandle.lastTranslation).toEqual({ x: 3, y: 0, z: 0 });
      expect(moves).toEqual([[13, 6, 0, 0, 0.5]]);
    } finally {
      session.teardown();
    }
  });
});
