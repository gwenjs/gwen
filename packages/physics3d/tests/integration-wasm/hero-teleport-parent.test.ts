/**
 * `teleport` of a 3D hero takes world numbers, under a parent too: real WASM, real `defineActor`,
 * dev and production. With no gravity, a hero moves only when the test moves it.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor, useEntityId, useTransform3D } from "#gwen/actor";
import type { EntityId, TransformSample3D } from "@gwenjs/schema";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCharacterController } from "../../src/composables/use-character-controller";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;
type Vec = readonly [number, number, number];
type Node = ReturnType<typeof useTransform3D>;
interface Actor {
  readonly id: EntityId;
  readonly node: Node;
}
type Hero = Actor & { readonly hero: ReturnType<typeof useCharacterController> };
interface Place {
  readonly at: Vec;
  readonly parent?: Actor;
  /** Radians about z. */
  readonly rotation?: number;
}

const DT = 1 / 60;
const TARGET = [3, 4, -5] as const;
/** A turn of 1.1 rad about (1, 2, 3). */
const s = Math.sin(0.55) / Math.sqrt(14);
const TURN = [s, 2 * s, 3 * s, Math.cos(0.55)] as const;
/** A quarter turn about y. */
const QUARTER = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };

const At = definePrefab([], { init: (_: void, set) => set.at3d(0, 0, 0) });

/** Spawns an actor at the local pose of `place`, under its parent. */
async function spawn(world: World, place: Place, body?: () => void): Promise<Actor> {
  let made: Actor | undefined;
  const def = defineActor(At, () => {
    const node = useTransform3D();
    made = { id: useEntityId(), node };
    body?.();
    return {};
  });
  await world.engine.use(def._plugin);
  const at: [number, number, number] = [...place.at];
  world.engine.run(() =>
    // The prefab has an `init`: a lone object would be read as its props.
    useActor(def).spawn(undefined, {
      at,
      ...(place.rotation === undefined ? {} : { rotation: place.rotation }),
      ...(place.parent === undefined ? {} : { parent: { entityId: place.parent.id } }),
    }),
  );
  if (made === undefined) throw new Error("no actor");
  return made;
}

async function spawnHero(world: World, place: Place): Promise<Hero> {
  let hero: Hero["hero"] | undefined;
  const actor = await spawn(world, place, () => {
    hero = useCharacterController();
    useCapsuleCollider({ radius: 0.3, height: 1 });
  });
  if (hero === undefined) throw new Error("no hero");
  return { ...actor, hero };
}

/** A parent moved off the origin, turned and unevenly scaled. */
async function spawnHolder(world: World): Promise<Actor> {
  const holder = await spawn(world, { at: [10, -2, 3] });
  holder.node.setRotation(...TURN);
  holder.node.setScale(2, 3, 0.5);
  return holder;
}

const xyz = (pose: { x: number; y: number; z: number } | undefined) => [
  pose?.x ?? Number.NaN,
  pose?.y ?? Number.NaN,
  pose?.z ?? Number.NaN,
];
const turnOf = (pose: TransformSample3D) => [pose.qx, pose.qy, pose.qz, pose.qw];
/** A pose, to about a ten thousandth. */
const near = (...values: readonly number[]) => values.map((value) => expect.closeTo(value, 4));

const bodyOf = (world: World, hero: Hero) => xyz(world.physics.getBodyState(hero.id)?.position);
/** The body and what is drawn of a hero. */
const places = (world: World, hero: Hero) => [bodyOf(world, hero), xyz(hero.node.world)];
const bothAt = (at: Vec) => [near(...at), near(...at)];

describe("hero teleport under a parent", () => {
  it("world place", async () => {
    const world = await openActorWorld(0);
    const holder = await spawnHolder(world);
    const hero = await spawnHero(world, { at: [1, 1, 1], parent: holder });
    await world.advance(2);
    // A kinematic body has the velocities of its last step: aim it away and turned, then step.
    const [x = 0, y = 0, z = 0] = bodyOf(world, hero);
    world.physics.setKinematicPosition(hero.id, { x: x + 1, y: y + 2, z: z + 3 }, QUARTER);
    await world.advance(1);
    const speeds = () => {
      const state = world.physics.getBodyState(hero.id);
      return [xyz(state?.linearVelocity), xyz(state?.angularVelocity)];
    };
    const [linear = [], angular = []] = speeds();
    expect(Math.min(Math.hypot(...linear), Math.hypot(...angular))).toBeGreaterThan(1);
    // A move of 1 m, then the parent moves: the teleport of the same frame drops the move.
    hero.hero.move({ x: 60, y: 0, z: 0 }, DT);
    holder.node.setPosition(-4, 5, 2);

    hero.hero.teleport(...TARGET);

    const turned = near(QUARTER.x, QUARTER.y, QUARTER.z, QUARTER.w);
    expect(places(world, hero)).toEqual(bothAt(TARGET));
    expect(turnOf(hero.node.world)).toEqual(turned);
    expect(speeds()).toEqual([near(...linear), near(...angular)]);
    await world.advance(1);
    expect(places(world, hero)).toEqual(bothAt(TARGET));
    expect(turnOf(hero.node.world)).toEqual(turned);
  });

  it("no slide", async () => {
    const world = await openActorWorld(0);
    const holder = await spawnHolder(world);
    const hero = await spawnHero(world, { at: [1, 1, 1], parent: holder });
    const child = await spawn(world, { at: [0, 2, 0], parent: hero });
    const reader = world.engine.tryInject("transform:3d");
    if (reader === undefined) throw new Error("no transform:3d");
    const refs = [reader.track(hero.id), reader.track(child.id)];
    const out: TransformSample3D = {
      ...{ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
      ...{ scaleX: 1, scaleY: 1, scaleZ: 1 },
    };
    /** The picture of each render: the hero, then its child. */
    const seen: number[][][] = [];
    world.engine.hooks.hook("engine:render", () => {
      seen.push(refs.map((ref) => (reader.read(ref, out) ? xyz(out) : xyz(undefined))));
    });
    await world.advance(3);
    const from = xyz(hero.node.world);
    const childFrom = xyz(child.node.world);
    /** Where the child is when the hero is at `at`: they turn and scale as before. */
    const under = (at: readonly number[]) =>
      at.map((value, i) => value + (childFrom[i] ?? 0) - (from[i] ?? 0));
    const picture = (at: readonly number[]) => [near(...at), near(...under(at))];

    hero.hero.teleport(...TARGET);

    expect(xyz(child.node.world)).toEqual(near(...under(TARGET)));
    seen.length = 0;
    // Half a step a frame: a render before the step, then alpha 0 and 0.5 after it.
    await world.handle.advance(4, DT / 2);
    expect(seen).toEqual([picture(from), picture(TARGET), picture(TARGET), picture(TARGET)]);

    // The control: a body moved by `setBodyState` is smoothed, halfway between the two places.
    const next = [10, 4, -5] as const;
    world.physics.setBodyState(hero.id, { position: { x: next[0], y: next[1], z: next[2] } });
    seen.length = 0;
    await world.handle.advance(4, DT / 2);
    const half = [6.5, 4, -5] as const;
    expect(seen).toEqual([picture(TARGET), picture(TARGET), picture(half), picture(next)]);
  });

  it("hero under a hero", async () => {
    const world = await openActorWorld(0);
    const top = await spawnHero(world, { at: [5, 1, 2], rotation: Math.PI / 2 });
    const low = await spawnHero(world, { at: [0, 3, 0], parent: top });
    await world.advance(2);
    const kept = places(world, top);

    low.hero.teleport(...TARGET);

    expect(places(world, low)).toEqual(bothAt(TARGET));
    expect(places(world, top)).toEqual(kept);
    await world.advance(1);
    expect(places(world, low)).toEqual(bothAt(TARGET));
    expect(places(world, top)).toEqual(kept);
  });

  it("two engines", async () => {
    const open = async () => {
      const world = await openActorWorld(0);
      const holder = await spawnHolder(world);
      const hero = await spawnHero(world, { at: [1, 1, 1], parent: holder });
      await world.advance(2);
      return { world, hero };
    };
    const one = await open();
    const two = await open();
    const kept = places(two.world, two.hero);

    one.hero.hero.teleport(...TARGET);

    expect(places(one.world, one.hero)).toEqual(bothAt(TARGET));
    expect(places(two.world, two.hero)).toEqual(kept);
    await one.world.advance(1);
    await two.world.advance(1);
    expect(places(one.world, one.hero)).toEqual(bothAt(TARGET));
    expect(places(two.world, two.hero)).toEqual(kept);
  });

  it("parent scale 0", async () => {
    const world = await openActorWorld(0);
    const holder = await spawn(world, { at: [10, 0, 0] });
    const hero = await spawnHero(world, { at: [1, 2, 3], parent: holder });
    await world.advance(2);
    holder.node.setScale(0, 0, 0);

    hero.hero.teleport(...TARGET);

    expect(bodyOf(world, hero)).toEqual(near(...TARGET));
    expect(xyz(hero.node.world).every((value) => Number.isFinite(value))).toBe(true);
    // No step: the node is where its own local pose puts it.
    holder.node.setScale(1, 1, 1);
    expect(xyz(hero.node.world)).toEqual(near(11, 2, 3));
  });
});
