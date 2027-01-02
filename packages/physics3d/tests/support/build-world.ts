/** A real physics3d world that builds bodies from a buffer of words. */
import { expect } from "vitest";

import { readCollisionEvents, type InternalCollisionEvent } from "@gwenjs/physics-core";
import { entityIndex } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import type { Physics3DWasmBridge } from "../../src/plugin/bridge";
import { EVENT_STRIDE_3D } from "../../src/plugin/constants";
import { Physics3DPlugin } from "../../src/plugin/index";
import { PHYSICS3D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import { encode, type Body } from "./body-record";

export const BUILD_EXPORTS = ["physics3d_reserve_body_buffer", "physics3d_build_bodies"];

const opened: RealEngineHandle[] = [];

export async function disposeWorlds(): Promise<void> {
  for (const handle of opened.splice(0)) await handle.dispose();
}

function isPhysics3d(engine: object): engine is Physics3DWasmBridge {
  return "physics3d_step" in engine;
}

/** An engine of the 3D variant with no physics world. */
export async function openEngine(maxEntities = 256) {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities, physicsHz: 60 });
  opened.push(handle);
  const wasm = handle.bridge.engine();
  const memory = handle.bridge.getLinearMemory();
  if (!isPhysics3d(wasm) || !(memory instanceof WebAssembly.Memory)) throw new Error("no 3D");
  return { handle, wasm, memory };
}

/** Every call asserts the build exports first: without them a test fails on that line. */
export async function openWorld(gravityY = -9.81, { maxEntities = 256, gravityX = 0 } = {}) {
  expect(PHYSICS3D_WASM_EXPORTS).toEqual(expect.arrayContaining(BUILD_EXPORTS));
  const { handle, wasm, memory } = await openEngine(maxEntities);
  const { engine } = handle;
  const gravity = { x: gravityX, y: gravityY, z: 0 };
  await engine.use(Physics3DPlugin({ maxEntities, gravity }));
  const slot = () => entityIndex(engine.createEntity());
  const write = (words: Uint32Array) => {
    const address = wasm.physics3d_reserve_body_buffer(words.length);
    new Uint32Array(memory.buffer, address, words.length).set(words);
    return address;
  };
  const build = (bodies: readonly Body[]) => {
    const words = encode(bodies);
    write(words);
    wasm.physics3d_build_bodies(words.length);
  };
  /** `[position, rotation, velocity, angular velocity]`, or `null` without a body. */
  const state = (of: number): number[] | null => {
    const read = wasm.physics3d_get_body_state(of);
    return read.length === 0 ? null : [...read];
  };
  const y = (of: number) => state(of)?.[1] ?? Number.NaN;
  /** A wide fixed box, its top face at y = 0. */
  const floor = () => {
    const colliders = [{ a: 40, b: 0.5, c: 40 }];
    build([{ slot: slot(), kind: 0, pose: [0, -0.5, 0], colliders }]);
  };
  /** The events of the last step, by slot. */
  const events = (): InternalCollisionEvent[] => {
    const count = wasm.physics3d_get_collision_event_count();
    const pool = Array.from({ length: count }, (): InternalCollisionEvent => {
      return { slotA: 0, slotB: 0, started: false };
    });
    const at = wasm.physics3d_get_collision_events_ptr();
    if (count > 0) {
      const view = new DataView(memory.buffer, at, count * EVENT_STRIDE_3D);
      const layout = { stride: EVENT_STRIDE_3D, idWidth: 4, flagsAt: 8 } as const;
      readCollisionEvents(view, count, pool, layout);
    }
    return pool;
  };
  /** Steps the world itself, so the plugin consumes no event, and returns every event. */
  const step = (frames: number) => {
    const seen: InternalCollisionEvent[] = [];
    for (let frame = 0; frame < frames; frame += 1) {
      wasm.physics3d_step(1 / 60);
      seen.push(...events());
    }
    return seen;
  };
  return { handle, engine, wasm, memory, slot, write, build, state, y, floor, events, step };
}

export type World = Awaited<ReturnType<typeof openWorld>>;

export function thrown(run: () => void): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}
