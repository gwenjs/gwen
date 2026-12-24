/** A real physics3d world with one body at rest on a ground, for the live collider setters. */
import { expect } from "vitest";

import type { Collider } from "./body-record";
import { openWorld } from "./build-world";

export const ALL = 0xffff_ffff;

/** Whose collider the setter changes, and whether the resting body sleeps at that moment. */
export interface Case {
  readonly target: "body" | "ground";
  readonly asleep: boolean;
}

export const CASES: readonly Case[] = [
  { target: "body", asleep: false },
  { target: "body", asleep: true },
  { target: "ground", asleep: false },
  { target: "ground", asleep: true },
];

export interface RestOptions extends Case {
  /** The ground is a triangle mesh. Default: a box. */
  readonly mesh?: boolean;
  /** Gravity along x, beside the usual gravity along y. */
  readonly gravityX?: number;
  /** The colliders of the body, ids `0..n`. Default: one box of half extent 0.5. */
  readonly body?: readonly Collider[];
  readonly ground?: Collider;
}

const CUBE: Collider = { a: 0.5, b: 0.5, c: 0.5 };
const CORNERS = [-40, 0, -40, 40, 0, -40, 40, 0, 40, -40, 0, 40];
const TRIANGLES = [0, 2, 1, 0, 3, 2];

/**
 * A body of mass 1 at rest at `y = 0.5` on a ground whose top is `y = 0`. It has slept when
 * `asleep`, and is still awake otherwise. `slot` is the slot of the target, collider id `0`.
 */
export async function openRest(options: RestOptions) {
  const { asleep, target, mesh = false, gravityX = 0, body = [CUBE], ground = {} } = options;
  const world = await openWorld(-9.81, { gravityX });
  const { wasm } = world;
  const floor = world.slot();
  if (mesh) {
    world.build([{ slot: floor, kind: 0, pose: [0, 0, 0] }]);
    wasm.physics3d_add_mesh_collider(
      floor,
      new Float32Array(CORNERS),
      new Uint32Array(TRIANGLES),
      0,
      0,
      0,
      false,
      ground.friction ?? 0.5,
      ground.restitution ?? 0,
      ground.membership ?? ALL,
      ground.filter ?? ALL,
      0,
    );
  } else {
    const slab = { a: 40, b: 0.5, c: 40, ...ground };
    world.build([{ slot: floor, kind: 0, pose: [0, -0.5, 0], colliders: [slab] }]);
  }
  const resting = world.slot();
  const colliders = body;
  world.build([{ slot: resting, mass: 1, pose: [0, 0.5, 0], fixedRotation: true, colliders }]);
  world.step(asleep ? 240 : 30);
  expect(wasm.physics3d_is_body_sleeping(resting)).toBe(asleep);
  const read = (index: number) => world.state(resting)?.[index] ?? Number.NaN;
  return {
    world,
    wasm,
    body: resting,
    slot: target === "body" ? resting : floor,
    step: world.step,
    x: () => read(0),
    y: () => read(1),
    vx: () => read(7),
    vy: () => read(8),
    asleep: () => wasm.physics3d_is_body_sleeping(resting),
    /** Puts the body back above the ground, at rest. */
    lift: () => {
      wasm.physics3d_set_body_state(resting, 0, 0.55, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0);
    },
  };
}
