/** `useJoint` in 2D, loaded by path (no entry exports it): real WASM, 1 unit per metre, +Y up. */
import { expect } from "vitest";

import * as actors from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import * as physics2d from "@gwenjs/physics2d";
import { GwenError, Types, type EntityId, type GwenLogEntry } from "@gwenjs/schema";

import type { useJoint as UseJoint } from "../../src/composables/use-joint";
import { openEngine } from "./build-world";

/** A variable, so that a missing file fails an assertion and not the whole test file. */
const SOURCE = "../../src/composables/use-joint.ts";

// A pool marks a released actor dormant only if it has a component.
const Marker = defineComponent({ name: "Marker", schema: { v: Types.u32 }, defaults: { v: 0 } });
const Prefab = actors.definePrefab([{ def: Marker, defaults: { v: 0 } }]);

export const WELD = { type: "fixed", anchorB: { x: -2 } } as const;
export const HINGE = { type: "revolute", anchorB: { x: -2 } } as const; // Hold `bodyB` 2 to the right.
export type Point = readonly [x: number, y: number];

/** A body and a sensor circle, in a factory. Sensors: joined bodies do not push each other. */
export function useBall(kind: "still" | "dynamic") {
  const body = kind === "still" ? physics2d.useStaticBody() : physics2d.useDynamicBody();
  physics2d.useSphereCollider({ radius: 0.5, sensor: true });
  return { id: actors.useEntityId(), body };
}

export function codeOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
  return "no error";
}

export async function openJoints(gravityY = -10) {
  const found: { useJoint?: typeof UseJoint } = await import(/* @vite-ignore */ SOURCE).catch(
    () => ({}),
  );
  const { useJoint } = found;
  expect(typeof useJoint, "useJoint").toBe("function");
  if (useJoint === undefined) throw new Error("no useJoint");
  const logged: GwenLogEntry[] = [];
  const providers = [{ handle: (line: GwenLogEntry) => void logged.push(line) }];
  const { handle, wasm, memory } = await openEngine(64, { providers, minLevel: "error" });
  const { engine } = handle;
  const gravity = { x: 0, y: gravityY };
  await engine.use(physics2d.Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  /** The id of every joint the world accepted. */
  const made: number[] = [];
  const add = wasm.physics_add_joint.bind(wasm);
  wasm.physics_add_joint = (kind, a, b) => {
    const id = add(kind, a, b);
    made.push(id);
    return id;
  };
  /** The ids still in the world. The probe enables them: not for a test on a disabled joint. */
  const alive = (): number[] => made.filter((id) => wasm.physics_change_joint(id, 1));
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  const define = (setup: () => void, name?: string) => {
    const factory = () => {
      setup();
      return {};
    };
    return name === undefined
      ? actors.defineActor(Prefab, factory)
      : actors.defineActor(name, Prefab, factory);
  };
  const spawn = async (setup: () => void, at: Point = [0, 0]) => {
    const def = define(setup);
    await engine.use(def._plugin);
    return engine.run(() => actors.useActor(def).spawn({ at: [...at] }));
  };
  const pooled = async (def: ReturnType<typeof define>) => {
    await engine.use(def._plugin);
    // Room to spare: a full pool logs an error.
    const poolDef = actors.defineActorPool(def, { size: 4 });
    await engine.use(poolDef.plugin);
    return engine.run(() => actors.useActorPool(poolDef));
  };
  const ball = (kind: "still" | "dynamic", at?: Point) => spawn(() => void useBall(kind), at);
  const pose = (id: EntityId) => physics.getPosition(id) ?? { x: NaN, y: NaN, rotation: NaN };
  const x = (id: EntityId) => pose(id).x;
  const y = (id: EntityId) => pose(id).y;
  const join = (options: Parameters<typeof useJoint>[0]) => engine.run(() => useJoint(options));
  const world = { useJoint, handle, engine, wasm, memory, physics, logged, made, alive, advance };
  const scene = { define, spawn, pooled, ball, pose, x, y, join };
  return { ...world, ...scene };
}

export type Joints = Awaited<ReturnType<typeof openJoints>>;
