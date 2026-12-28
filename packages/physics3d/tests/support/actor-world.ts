/** Real physics3d worlds for the tests of the actor body, and composables on its 3D encoder. */
import { existsSync } from "node:fs";
import { expect } from "vitest";

import { defineActor, defineActorPool, definePrefab, useActor, useActorPool } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { GwenError, Types, type EntityId, type GwenLogEntry } from "@gwenjs/schema";
import "../../src/augment";
import { usePhysics3D } from "../../src/composables";
import type * as Encoder from "../../src/plugin/actor-body";
import type { Body3D, Collider3D } from "../../src/plugin/actor-body";
import type { Physics3DWasmBridge } from "../../src/plugin/bridge";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { BodyKind } from "../../src/types/bodies";
import type { CollisionContact } from "../../src/types/events";

const SOURCE = new URL("../../src/plugin/actor-body.ts", import.meta.url);
const Marker = defineComponent({
  name: "ActorBody3DMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
const opened: RealEngineHandle[] = [];
let encoder: typeof Encoder;

export async function disposeActorWorlds(): Promise<void> {
  for (const handle of opened.splice(0)) await handle.dispose();
}

export async function loadEncoder(): Promise<void> {
  expect(existsSync(SOURCE), "the 3D encoder of the actor body").toBe(true);
  encoder = await import("../../src/plugin/actor-body");
}

/** The record of the actor being built. */
export const useRecord = () => encoder.useActorBody3D(usePhysics3D());

/** A body composable named `name`. */
export function useBody(kind: BodyKind, options: Omit<Body3D, "kind"> = {}, name = "useBody") {
  const record = useRecord();
  record.declare({ kind, ...options }, name);
  return record;
}

/** A collider composable. */
export const useShape = (collider: Collider3D) => useRecord().add(collider);

/** A shape the build record holds: it takes `oneWay`. */
export type Primitive = Extract<Collider3D, { shape: { type: "box" | "sphere" | "capsule" } }>;

type Mesh = Extract<Collider3D, { shape: { type: "mesh" | "convex" } }>;

export const box = (x = 0): Primitive => ({
  shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
  offsetX: x,
});
export const sphere = (x = 0): Primitive => ({
  shape: { type: "sphere", radius: 0.5 },
  offsetX: x,
});
export const capsule = (x = 0): Primitive => ({
  shape: { type: "capsule", radius: 0.25, halfHeight: 0.25 },
  offsetX: x,
});
const corners = [-0.5, 0.5].flatMap((x) =>
  [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].flatMap((z) => [x, y, z])),
);
export const convex = (x = 0): Mesh => ({
  shape: { type: "convex", vertices: new Float32Array(corners) },
  offsetX: x,
});
/** A flat square 1 m wide, 0.5 above the body. */
export const square = () => ({
  vertices: new Float32Array([-0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5]),
  indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
});
export const mesh = (x = 0): Mesh => ({
  shape: { type: "mesh", ...square() },
  offsetX: x,
});
/** Flat, 2 m wide, 0.5 above the body. A heightfield takes no offset: it sits at the body. */
export const heightfield = (): Collider3D => ({
  shape: {
    type: "heightfield",
    heights: new Float32Array([0.5, 0.5, 0.5, 0.5]),
    rows: 2,
    cols: 2,
    scaleX: 2,
    scaleZ: 2,
  },
});

export function thrown(run: () => void): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

/** The code of an engine error, else its text: a failed spawn reads as an assertion. */
export const codeOf = (error: unknown) => (error instanceof GwenError ? error.code : String(error));

function isPhysics3d(engine: object): engine is Physics3DWasmBridge {
  return "physics3d_step" in engine;
}

export async function openActorWorld(gravityY = -10, hz = 60) {
  await loadEncoder();
  const logged: GwenLogEntry[] = [];
  const provider = { handle: (line: GwenLogEntry) => void logged.push(line) };
  const handle = await createRealEngine({
    variant: "physics3d",
    maxEntities: 128,
    physicsHz: hz,
    logger: { providers: [provider], minLevel: "warn" },
  });
  opened.push(handle);
  const { engine } = handle;
  const wasm = handle.bridge.engine();
  const memory = handle.bridge.getLinearMemory();
  if (!isPhysics3d(wasm) || !(memory instanceof WebAssembly.Memory)) throw new Error("no 3D");
  await engine.use(Physics3DPlugin({ maxEntities: 128, gravity: { x: 0, y: gravityY, z: 0 } }));
  const physics = engine.inject("physics3d");
  const contacts: CollisionContact[] = [];
  /** The collider ids of each sensor owner that went active. */
  const sensed: (readonly [EntityId, number])[] = [];
  engine.hooks.hook("physics:collision", (list) => void contacts.push(...list));
  engine.hooks.hook("physics:sensor:changed", (id, sensorId, state) => {
    if (state.isActive) sensed.push([id, sensorId]);
  });
  const messages = (level: string) =>
    logged.filter((line) => line.level === level).map((line) => line.message);
  const define = (setup: () => void, name?: string) => {
    const factory = () => {
      setup();
      return {};
    };
    return name === undefined ? defineActor(Prefab, factory) : defineActor(name, Prefab, factory);
  };
  const spawnDef = async (def: ReturnType<typeof define>) => {
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn());
  };
  /** Spawns an actor whose factory is `setup`. */
  const spawn = (setup: () => void, name?: string) => spawnDef(define(setup, name));
  /** A pool of one actor whose factory is `setup`. */
  const pooled = async (setup: () => void) => {
    const def = define(setup);
    await engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await engine.use(poolDef.plugin);
    const pool = engine.run(() => useActorPool(poolDef));
    return {
      acquire: () => engine.run(() => pool.acquire()),
      release: (id: EntityId) => void pool.release(id),
    };
  };
  /** The second life of a pooled actor whose factory is `setup`. */
  const reused = async (setup: () => void) => {
    const pool = await pooled(setup);
    pool.release(pool.acquire());
    await handle.advance(1, 1 / 60);
    return pool.acquire();
  };
  /** A ball of radius 0.25 made by the service, not by a record. */
  const ball = (x: number, y = 2, vy = 0) => {
    const id = engine.createEntity();
    physics.createBody(id, {
      initialPosition: { x, y, z: 0 },
      initialLinearVelocity: { x: 0, y: vy, z: 0 },
    });
    physics.addCollider(id, { shape: { type: "sphere", radius: 0.25 } });
    return id;
  };
  const position = (id: EntityId) => physics.getBodyState(id)?.position;
  const y = (id: EntityId) => Math.round((position(id)?.y ?? Number.NaN) * 10) / 10;
  const velocity = (id: EntityId) => physics.getLinearVelocity(id);
  const advance = (frames: number) => handle.advance(frames, 1 / hz);
  /** The highest upward speed of each of `ids` over `frames`. */
  const rebounds = async (ids: readonly EntityId[], frames: number) => {
    const up = ids.map(() => 0);
    for (let frame = 0; frame < frames; frame += 1) {
      await advance(1);
      ids.forEach((id, i) => (up[i] = Math.max(up[i] ?? 0, velocity(id)?.y ?? 0)));
    }
    return up;
  };
  /** Which of the balls rest on a top face 0.5 high. */
  const rests = (ids: readonly EntityId[]) =>
    ids.map((id) => Math.abs((position(id)?.y ?? Number.NaN) - 0.75) < 0.05);
  /** Disposes this world before the end of the test. */
  const close = async () => {
    opened.splice(opened.indexOf(handle), 1);
    await handle.dispose();
  };
  return {
    rests,
    close,
    handle,
    engine,
    physics,
    wasm,
    memory,
    contacts,
    sensed,
    messages,
    define,
    spawn,
    spawnDef,
    pooled,
    reused,
    ball,
    y,
    velocity,
    advance,
    rebounds,
  };
}
