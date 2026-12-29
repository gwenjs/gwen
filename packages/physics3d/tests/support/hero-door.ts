/** A world with a floor, doors, walls and 3D heroes, for the hero door tests: real WASM. */
import { expect } from "vitest";

import { defineActor, definePrefab, useActor, useEntityId, useTransform3D } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import type { PhysicsGroup } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCharacterController } from "../../src/composables/use-character-controller";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useStaticBody } from "../../src/composables/use-static-body";
import { openActorWorld } from "./actor-world";

export type World = Awaited<ReturnType<typeof openActorWorld>>;
export type Cell = { readonly fps: number; readonly loop: "guide" | "gravity"; met?: string };
/** Along x and z. */
export type Flat = readonly [number, number];
export type Vec = readonly [number, number, number];
export type Kind = "static" | "door" | "crate";
type Parent = { id: EntityId; at: Vec };
export type Boxes = Awaited<ReturnType<typeof spawnBox>>[];

export const CELLS: readonly Cell[] = [30, 60].flatMap((fps) =>
  (["guide", "gravity"] as const).map((loop) => ({ fps, loop })),
);
export const OFFSETS = [0, 0.007, 0.014, 0.021, 0.028];
export const RADIUS = 0.3;
/** Hero bottom under its centre. */
export const HALF = 0.8;
export const SKIN = 0.02;
export const SPAN = 12;
/** The lanes are `apart` along z, on a floor that ends at z = `floor`. */
export type Room = { readonly apart: number; readonly floor: number };
const ROOM: Room = { apart: SPAN, floor: 450 };

const At = definePrefab([], { init: (_: void, set) => set.at3d(0, 0, 0) });

const turned = (yaw: number, [x, z]: Flat): Flat => [
  x * Math.cos(yaw) + z * Math.sin(yaw),
  z * Math.cos(yaw) - x * Math.sin(yaw),
];

export function position(world: World, id: EntityId) {
  const at = world.physics.getBodyState(id)?.position;
  if (at === undefined) throw new Error("no body");
  return { x: at.x, y: at.y, z: at.z };
}

/** A box of `size` centred at `at`. A door and a crate move, a door by `speed`. */
export async function spawnBox(
  world: World,
  kind: Kind,
  at: Vec,
  size: Vec,
  yaw = 0,
  group?: PhysicsGroup,
) {
  const speed = { x: 0, y: 0, z: 0 };
  let id: EntityId | undefined;
  await world.spawn(() => {
    const node = useTransform3D();
    node.setPosition(...at);
    node.setRotation(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
    id = useEntityId();
    if (kind === "static") useStaticBody();
    else if (kind === "crate") useDynamicBody();
    else {
      const body = useKinematicBody();
      onUpdate(() => body.setVelocity(speed.x, speed.y, speed.z));
    }
    useBoxCollider({ w: size[0], h: size[1], d: size[2], ...(group && { group }) });
  });
  if (id === undefined) throw new Error("no box");
  return { id, speed };
}

/** A hero at the world point `at`, child of `parent`. It walks at the x and z of `walk`. */
async function spawnHero(
  world: World,
  loop: Cell["loop"],
  at: Vec,
  parent?: Parent,
  group?: PhysicsGroup,
) {
  const walk = { x: 0, y: 0, z: 0 };
  let hero: ReturnType<typeof useCharacterController> | undefined;
  let id: EntityId | undefined;
  const def = defineActor(At, () => {
    useTransform3D();
    id = useEntityId();
    const made = useCharacterController();
    useCapsuleCollider({ radius: RADIUS, height: 1, ...(group && { group }) });
    hero = made;
    onUpdate((dt) => {
      const rest = loop === "guide" ? 0 : -20 * dt;
      walk.y = made.grounded ? rest : walk.y - 20 * dt;
      made.move(walk, dt);
    });
    return {};
  });
  await world.engine.use(def._plugin);
  const [px, py, pz] = parent?.at ?? [0, 0, 0];
  world.engine.run(() =>
    useActor(def).spawn(undefined, {
      at: [at[0] - px, at[1] - py, at[2] - pz],
      ...(parent === undefined ? {} : { parent: { entityId: parent.id } }),
    }),
  );
  if (hero === undefined || id === undefined) throw new Error("no hero");
  const start = position(world, id);
  expect(Math.hypot(start.x - at[0], start.y - at[1], start.z - at[2]), "start").toBeLessThan(1e-4);
  return { hero, id, walk };
}

export async function spawnHeroes(
  world: World,
  cell: Cell,
  ats: readonly Vec[],
  parent?: Parent,
  groups: readonly (PhysicsGroup | undefined)[] = [],
) {
  const heroes: Awaited<ReturnType<typeof spawnHero>>[] = [];
  for (const [i, at] of ats.entries())
    heroes.push(await spawnHero(world, cell.loop, at, parent, groups[i]));
  return heroes;
}

/** A box 2 m high on the floor, in the frame of its lane. A `door` part is of the asked kind. */
export type Part = { at: Flat; w: number; d: number; door: boolean; group?: PhysicsGroup };
/** `group` is the one of the hero. */
export type Lane = {
  yaw: number;
  off: number;
  parts: readonly Part[];
  start: Flat;
  group?: PhysicsGroup;
};
/** `seconds` of frames, and what `each` reads after each one. */
export async function frames(
  world: World,
  cell: Cell,
  seconds: number,
  each: (frame: number) => void,
) {
  for (let frame = 0; frame < Math.round(seconds * cell.fps); frame += 1) {
    await world.advance(1);
    each(frame);
  }
}

/** A floor, the lanes, and a hero at rest in each. `doors` are the `door` parts, in lane order. */
export async function stage(
  cell: Cell,
  lanes: readonly Lane[],
  kind: Kind,
  under?: Vec,
  { apart, floor }: Room = ROOM,
) {
  const world = await openActorWorld(-10, cell.fps);
  // The floor starts at z = -50.
  await spawnBox(world, "static", [0, -0.5, (floor - 50) / 2], [40, 1, floor + 50]);
  const doors: Boxes = [];
  for (const [i, lane] of lanes.entries()) {
    for (const part of lane.parts) {
      const [x, z] = turned(lane.yaw, part.at);
      const at: Vec = [x, 1, z + i * apart];
      const size: Vec = [part.w, 2, part.d];
      const of = part.door ? kind : "static";
      const box = await spawnBox(world, of, at, size, lane.yaw, part.group);
      if (part.door) doors.push(box);
    }
  }
  let parent: Parent | undefined;
  if (under !== undefined) {
    await world.spawn(() => {
      useTransform3D().setPosition(...under);
      parent = { id: useEntityId(), at: under };
    });
  }
  await world.advance(1);
  const ats = lanes.map((lane, i): Vec => {
    const [x, z] = turned(lane.yaw, lane.start);
    return [x, HALF + SKIN, z + i * apart];
  });
  const groups = lanes.map((lane) => lane.group);
  const heroes = await spawnHeroes(world, cell, ats, parent, groups);
  await world.advance(3);
  const walk = (velocity: Flat) =>
    heroes.forEach((hero, i) => {
      [hero.walk.x, hero.walk.z] = turned(lanes[i]?.yaw ?? 0, velocity);
    });
  const read = () => heroes.map((hero) => position(world, hero.id));
  const run = (seconds: number, each: (frame: number) => void = () => {}) =>
    frames(world, cell, seconds, each);
  return { world, doors, heroes, walk, read, run };
}
