/**
 * Heroes, doors and walls of a real physics2d world, public API only. Places are in metres with y
 * up, speeds in m/s. Each run of a test has its own lane: many runs share a world.
 */
import { expect } from "vitest";

import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { defineCollisions, type Contact2D } from "@gwenjs/physics-core";
import {
  Physics2DPlugin,
  useBoxCollider,
  useCapsuleCollider,
  useCharacterController,
  useKinematicBody,
  useStaticBody,
} from "@gwenjs/physics2d";
import type { EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab, useActor, useEntityId } from "#gwen/actor";
import { onUpdate } from "#gwen/system";

/** World units per metre. */
const UNIT = 50;
export const RATES = [30, 60] as const;
export const SPEEDS = [0.5, 1, 2, 4] as const;
export const SHAPES = ["box", "capsule"] as const;
/** A hero is 0.6 by 1 m. */
export const HALF = [0.3, 0.5] as const;
/** The centre of a hero one gap above a floor at y = 0. */
export const REST = 0.51;

export type Shape = (typeof SHAPES)[number];
export type Point = readonly [x: number, y: number];
/** A centre at `seconds` of run. */
export type Path = (seconds: number) => Point;

export const still =
  (x: number, y: number): Path =>
  () => [x, y];
export const line =
  ([x, y]: Point, [vx, vy]: Point): Path =>
  (seconds) => [x + vx * seconds, y + vy * seconds];

const Groups = defineCollisions({ hero: ["solid", "hero"], solid: ["hero"], ghost: [] });

export interface BlockSpec {
  readonly size: Point;
  /** A static body takes its place at 0 s. A kinematic one follows its path. */
  readonly path: Path;
  readonly fixed?: boolean;
  readonly sensor?: boolean;
  readonly oneWay?: boolean;
  /** In a group the hero does not collide with. */
  readonly excluded?: boolean;
}

export interface HeroSpec {
  readonly shape: Shape;
  readonly at: Point;
  /** Wanted velocity. `y` is read in top view only. */
  readonly walk?: Point;
  readonly jump?: boolean;
  /** The loop gives gravity at each frame: else it keeps vy at 0 on the ground. */
  readonly gravity?: boolean;
  /** It asks `onMeet`. */
  readonly listens?: boolean;
}

export interface Hero {
  readonly id: EntityId;
  /** What `onMeet` was told, and by which `move()`: 1 for the first. */
  readonly met: [other: EntityId, contact: Contact2D, move: number][];
  /** The `move()` calls made. */
  readonly moves: () => number;
}

const openHandles: RealEngineHandle[] = [];

export async function disposeViews(): Promise<void> {
  for (const handle of openHandles.splice(0)) await handle.dispose();
}

const At = definePrefab([]);

/** A world at `hz`: a side view with gravity, or a `top` view with none. */
export async function openView(hz: number, top = false) {
  const maxEntities = 512;
  const handle = await createRealEngine({ variant: "physics2d", maxEntities, physicsHz: hz });
  openHandles.push(handle);
  const { engine } = handle;
  const gravity = top ? { x: 0, y: 0 } : undefined;
  await engine.use(Physics2DPlugin({ maxEntities, ...(gravity && { gravity }) }));
  const physics = engine.inject("physics2d");
  /** Frames run, and whether heroes and blocks move. */
  const clock = { frame: 0, on: false };
  const heroes: Hero[] = [];
  let made: Hero | undefined;
  let madeId: EntityId | undefined;

  const block = defineActor(At, (spec: BlockSpec) => {
    madeId = useEntityId();
    const body = spec.fixed ? undefined : useKinematicBody();
    if (spec.fixed) useStaticBody();
    onUpdate(() => {
      if (!clock.on || body === undefined) return;
      const [x, y] = spec.path(clock.frame / hz);
      body.moveTo(x * UNIT, -y * UNIT);
    });
    useBoxCollider({
      w: spec.size[0] * UNIT,
      h: spec.size[1] * UNIT,
      sensor: spec.sensor ?? false,
      oneWay: spec.oneWay ?? false,
      group: spec.excluded ? Groups.ghost : Groups.solid,
    });
    return {};
  });

  const hero = defineActor(At, (spec: HeroSpec) => {
    const id = useEntityId();
    const controller = useCharacterController();
    const [w, h] = [2 * HALF[0] * UNIT, 2 * HALF[1] * UNIT];
    if (spec.shape === "box") useBoxCollider({ w, h, group: Groups.hero });
    else useCapsuleCollider({ radius: w / 2, height: h, group: Groups.hero });
    const met: Hero["met"] = [];
    let moves = 0;
    if (spec.listens) controller.onMeet((other, contact) => met.push([other, contact, moves + 1]));
    const [vx, vz] = spec.walk ?? [0, 0];
    const velocity = { x: vx * UNIT, y: 0 };
    let vy = 0;
    onUpdate((dt) => {
      if (!clock.on) return;
      if (top) vy = vz;
      else if (!controller.grounded) vy -= 20 * dt;
      else if (spec.jump) vy = 6;
      else vy = spec.gravity ? -20 * dt : 0;
      velocity.y = -vy * UNIT;
      controller.move(velocity, dt);
      moves += 1;
    });
    made = { id, met, moves: () => moves };
    return {};
  });
  await engine.use(block._plugin);
  await engine.use(hero._plugin);

  const place = (id: EntityId): Point => {
    const at = physics.getPosition(id);
    if (!at) throw new Error("no body");
    return [at.x / UNIT, -at.y / UNIT];
  };

  return {
    place,
    addBlock(spec: BlockSpec): EntityId {
      const [x, y] = spec.path(0);
      madeId = undefined;
      engine.run(() => useActor(block).spawn(spec, { at: [x * UNIT, -y * UNIT] }));
      if (madeId === undefined) throw new Error("no block");
      return madeId;
    },
    addHero(spec: HeroSpec): Hero {
      const [x, y] = spec.at;
      made = undefined;
      engine.run(() => useActor(hero).spawn(spec, { at: [x * UNIT, -y * UNIT] }));
      if (made === undefined) throw new Error("no hero");
      heroes.push(made);
      return made;
    },
    /** One step with all at rest, then `frames` of game, `each` read after each one. */
    async run(frames: number, each: (frame: number) => void): Promise<void> {
      await handle.advance(1, 1 / hz);
      clock.on = true;
      for (let frame = 1; frame <= frames; frame += 1) {
        clock.frame = frame;
        await handle.advance(1, 1 / hz);
        // One `move()` a frame, at 30 Hz too.
        const moved = heroes.map((one) => one.moves());
        expect(new Set(moved), `moves at frame ${frame}`).toEqual(new Set([frame]));
        each(frame);
      }
    },
  };
}

export type View = Awaited<ReturnType<typeof openView>>;
