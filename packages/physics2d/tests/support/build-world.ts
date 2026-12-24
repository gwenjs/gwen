/** A real physics2d world that builds bodies from a buffer of words. */
import { expect } from "vitest";

import { readCollisionEvents } from "@gwenjs/physics-core";
import { entityIndex } from "@gwenjs/schema";
import {
  createRealEngine,
  type CreateRealEngineOptions,
  type RealEngineHandle,
} from "@gwenjs/core/testing";
import "../../src/augment";
import * as layout from "../../src/plugin/body-record";
import { Physics2DPlugin } from "../../src/plugin/index";
import { PHYSICS2D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import { PHYSICS2D_WASM_EVENT_STRIDE, type InternalCollisionEvent } from "../../src/types/index";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import { BODY, COLLIDER, encode, type Body } from "./body-record";

export const BUILD_EXPORTS = ["physics_reserve_body_buffer", "physics_build_bodies"];

const opened: RealEngineHandle[] = [];

export async function disposeWorlds(): Promise<void> {
  for (const handle of opened.splice(0)) await handle.dispose();
}

function isPhysics2d(engine: object): engine is Physics2DWasmBridge {
  return "physics_step" in engine;
}

export async function openEngine(maxEntities = 256, logger?: CreateRealEngineOptions["logger"]) {
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities,
    physicsHz: 60,
    ...(logger === undefined ? {} : { logger }),
  });
  opened.push(handle);
  const wasm = handle.bridge.engine();
  const memory = handle.bridge.getLinearMemory();
  if (!isPhysics2d(wasm) || !(memory instanceof WebAssembly.Memory)) throw new Error("no 2D");
  return { handle, wasm, memory };
}

/** Every call asserts the build exports first: without them a test fails on that line. */
export async function openWorld(gravityY = -9.81, { maxEntities = 256, ppm = 1 } = {}) {
  expect(PHYSICS2D_WASM_EXPORTS).toEqual(expect.arrayContaining(BUILD_EXPORTS));
  const { handle, wasm, memory } = await openEngine(maxEntities);
  const { engine } = handle;
  const gravity = { x: 0, y: gravityY };
  await engine.use(Physics2DPlugin({ maxEntities, pixelsPerMeter: ppm, gravity }));
  const physics = engine.inject("physics2d");
  const slot = () => entityIndex(engine.createEntity());
  const write = (words: Uint32Array) => {
    const address = wasm.physics_reserve_body_buffer(words.length);
    new Uint32Array(memory.buffer, address, words.length).set(words);
    return address;
  };
  const build = (bodies: readonly Body[]) => {
    const words = encode(bodies);
    write(words);
    wasm.physics_build_bodies(words.length);
  };
  /** `[x, y, rotation, vx, vy]`, or `null` without a body. */
  const state = (of: number): number[] | null => {
    const view = () => new Float32Array(memory.buffer, wasm.physics_get_read_scratch_ptr(), 3);
    if (!wasm.physics_read_position(of)) return null;
    const pose = [...view()];
    wasm.physics_read_linear_velocity(of);
    return [...pose, ...view().subarray(0, 2)];
  };
  const y = (of: number) => state(of)?.[1] ?? Number.NaN;
  /** A wide fixed box with collider id 3, its top face at y = 0. */
  const floor = (groups = 0xffff_ffff) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", 0, -0.5);
    physics.addBoxCollider(id, 40, 0.5, { colliderId: 3 });
    wasm.physics_set_collider_groups(entityIndex(id), 3, groups, groups);
  };
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  /** The events of the last step, by slot: the plugin names no body it did not add itself. */
  const events = (): InternalCollisionEvent[] => {
    const count = wasm.physics_get_collision_event_count();
    const pool = Array.from({ length: count }, (): InternalCollisionEvent => {
      return { slotA: 0, slotB: 0, started: false };
    });
    const stride = PHYSICS2D_WASM_EVENT_STRIDE;
    const at = wasm.physics_get_collision_events_ptr();
    if (count > 0) {
      const view = new DataView(memory.buffer, at, count * stride);
      readCollisionEvents(view, count, pool, { stride, idWidth: 4 });
    }
    return pool;
  };
  /** Advances one frame at a time and returns every event. */
  const eventsOver = async (frames: number) => {
    const seen: InternalCollisionEvent[] = [];
    for (let frame = 0; frame < frames; frame += 1) {
      await advance(1);
      seen.push(...events());
    }
    return seen;
  };
  return { handle, engine, wasm, memory, slot, write, build, state, y, floor, advance, eventsOver };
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

/** The same body through the calls that exist without the buffer. A dynamic body with a mass
 * takes colliders of density 0: the mass is its total. */
export function separately({ wasm }: World, body: Body): void {
  const b = { ...BODY, ...body };
  const [x, y] = b.pose ?? [];
  const ccd = b.ccd === undefined ? undefined : Number(b.ccd);
  const raw = wasm.physics_add_rigid_body(
    b.slot,
    x,
    y,
    b.kind,
    b.mass,
    b.gravityScale,
    b.linearDamping,
    b.angularDamping,
    b.vx,
    b.vy,
    ccd,
    b.iterations,
  );
  if (b.fixedRotation) wasm.physics_set_fixed_rotation(b.slot, true);
  (b.colliders ?? []).forEach((part, id) => {
    const c = { ...COLLIDER, ...part };
    const density = b.kind === 1 && b.mass > 0 ? 0 : c.density;
    const sensor = c.flags & layout.COLLIDER_FLAG_SENSOR;
    const material = [c.restitution, c.friction, sensor, density] as const;
    const rest = [c.membership, c.filter, id, c.x, c.y] as const;
    const oneWay = c.flags & layout.COLLIDER_FLAG_ONE_WAY;
    if (c.kind === 0) wasm.physics_add_box_collider(raw, c.a, c.b, ...material, ...rest, oneWay);
    else if (c.kind === 1) wasm.physics_add_ball_collider(raw, c.a, ...material, ...rest);
    else wasm.physics_add_capsule_collider(raw, c.a, c.b, ...material, ...rest, oneWay);
  });
}
