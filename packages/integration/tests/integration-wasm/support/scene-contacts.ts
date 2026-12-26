/** A Town scene (ball, ground) and its three `physics:collision` listeners: global, a system, the ball actor. */
import { Types, type EntityId } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import type { SceneFactory } from "#gwen/scene";
import { defineActor, definePrefab, useActor, useEntityId } from "#gwen/actor";
import { defineComponent, useHook } from "#gwen/core";
import { defineSystem } from "#gwen/system";
import { defineScene, onEnter, onExit, useSystem } from "#gwen/scene";
import { createRealEngine, setEntityDormant, type RealEngineHandle } from "@gwenjs/core/testing";
import { runScenes } from "../../fixtures/scene-driver/index";

export const ONE = { started: 1, stopped: 0 };
export const NONE = { started: 0, stopped: 0 };

export interface Contact {
  readonly entityA: EntityId;
  readonly entityB: EntityId;
  readonly started: boolean;
}

export interface Heard {
  readonly frame: number;
  readonly started: boolean;
  readonly a: EntityId;
  readonly b: EntityId;
  readonly afterExit: boolean;
}

export interface Dim {
  readonly variant: "physics2d" | "physics3d";
  install(handle: RealEngineHandle): Promise<void>;
  ballBody(): void;
  groundBody(far: boolean): void;
  moveAway(handle: RealEngineHandle, ball: EntityId): void;
}

export interface Town {
  readonly name: string;
  readonly scene: SceneFactory;
  readonly system: Heard[];
  readonly actor: Heard[];
  readonly ids: EntityId[];
  readonly flags: { exited: boolean };
}

export interface World {
  readonly handle: RealEngineHandle;
  readonly engine: GwenEngine;
  readonly dim: Dim;
  readonly global: Heard[];
  readonly errors: unknown[];
  frame: number;
  readonly after: Map<number, Array<() => void>>;
}

const Marker = defineComponent({
  name: "ScContactsMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
let counter = 0;

const opened: World[] = [];
export async function closeWorlds(): Promise<void> {
  for (const world of opened.splice(0)) await world.handle.dispose();
}

/** A real engine with the physics plugin of `dim` and the scene runtime, stopped by {@link closeWorlds}. */
export async function openWorld(dim: Dim): Promise<World> {
  const handle = await createRealEngine({
    variant: dim.variant,
    maxEntities: 64,
    physicsHz: 60,
    scenes: true,
  });
  let kept = false;
  try {
    const world: World = {
      handle,
      engine: handle.engine,
      dim,
      global: [],
      errors: [],
      frame: 0,
      after: new Map(),
    };
    await dim.install(handle);
    // Registered after the physics plugin: these hooks run after its step, before its dispatch.
    handle.engine.hooks.hook("engine:before-update", () => {
      for (const action of world.after.get(world.frame) ?? []) action();
    });
    handle.engine.hooks.hook("physics:collision", (contacts) => {
      for (const contact of contacts) world.global.push(heard(world, contact, false));
    });
    handle.engine.hooks.hook("engine:error", (error) => void world.errors.push(error));
    opened.push(world);
    kept = true;
    return world;
  } finally {
    if (!kept) await handle.dispose();
  }
}

function heard(world: World, contact: Contact, afterExit: boolean): Heard {
  return {
    frame: world.frame,
    started: contact.started,
    a: contact.entityA,
    b: contact.entityB,
    afterExit,
  };
}

/** A scene with a ball, a ground (a `far` one is never touched), a system and the ball's own hook. */
export async function makeTown(
  world: World,
  name: string,
  options: { readonly keepAlive: boolean; readonly far: boolean },
): Promise<Town> {
  counter += 1;
  const tag = `${name}${counter}`;
  const system: Heard[] = [];
  const actor: Heard[] = [];
  const ids: EntityId[] = [];
  const flags = { exited: false };
  const Ball = defineActor(`ScBall${tag}`, Prefab, () => {
    const ball = useEntityId();
    ids.push(ball);
    world.dim.ballBody();
    useHook("physics:collision", (contacts) => {
      for (const contact of contacts) {
        if (contact.entityA !== ball && contact.entityB !== ball) continue;
        actor.push(heard(world, contact, flags.exited));
      }
    });
  });
  const Ground = defineActor(`ScGround${tag}`, Prefab, () => {
    ids.push(useEntityId());
    world.dim.groundBody(options.far);
  });
  const Probe = defineSystem(`ScProbe${tag}`, () => {
    useHook("physics:collision", (contacts) => {
      for (const contact of contacts) system.push(heard(world, contact, flags.exited));
    });
  });
  await world.engine.use(Ball._plugin);
  await world.engine.use(Ground._plugin);
  const scene = defineScene(
    name,
    () => {
      useSystem(Probe());
      const ball = useActor(Ball);
      const ground = useActor(Ground);
      onEnter(() => {
        ball.spawn();
        ground.spawn();
      });
      onExit(() => {
        flags.exited = true;
      });
    },
    { keepAlive: options.keepAlive },
  );
  return { name, scene, system, actor, ids, flags };
}

export async function enter(world: World, ...towns: Town[]): Promise<void> {
  const first = towns[0];
  if (first === undefined) return;
  await runScenes(
    world.engine,
    towns.map((town) => town.scene),
    first.name,
  );
}

export async function runTo(world: World, last: number): Promise<void> {
  while (world.frame < last) {
    world.frame += 1;
    await world.handle.advance(1, 1 / 60);
  }
}

/** Run `action` after the physics step of `frame`, before its contacts are dispatched. */
export function afterStep(world: World, frame: number, action: () => void): void {
  const actions = world.after.get(frame) ?? [];
  actions.push(action);
  world.after.set(frame, actions);
}

export function setDormant(world: World, id: EntityId, dormant: boolean): void {
  if (!setEntityDormant(world.engine, id, dormant)) throw new Error("scene-contacts: no entity");
}

export interface Count {
  started: number;
  stopped: number;
}

/** The started and stopped counts of `list` from frame `from` to frame `to`, both included. */
export function tally(list: readonly Heard[], from: number, to: number): Count {
  const inside = list.filter((item) => item.frame >= from && item.frame <= to);
  const started = inside.filter((item) => item.started).length;
  return { started, stopped: inside.length - started };
}

export function tallies(world: World, town: Town, from: number, to: number): Seen {
  return {
    global: tally(world.global, from, to),
    system: tally(town.system, from, to),
    actor: tally(town.actor, from, to),
  };
}

export type Seen = Record<"global" | "system" | "actor", Count>;

interface Plan {
  readonly sleep: number;
  readonly wake: number;
  readonly away: boolean;
}

/** A keepAlive Town entered and run to frame `last`; the ball sleeps and wakes as `plan` says. */
export async function sleepRun(
  dim: Dim,
  last: number,
  plan?: Plan,
): Promise<{ world: World; town: Town }> {
  const world = await openWorld(dim);
  const town = await makeTown(world, "Town", { keepAlive: true, far: false });
  await enter(world, town);
  const [ball] = town.ids;
  if (ball === undefined) throw new Error("the ball was not spawned");
  if (plan !== undefined) {
    afterStep(world, plan.sleep, () => setDormant(world, ball, true));
    afterStep(world, plan.wake, () => {
      setDormant(world, ball, false);
      if (plan.away) dim.moveAway(world.handle, ball);
    });
  }
  await runTo(world, last);
  return { world, town };
}

/** Contact in `Left` (frame 21), then `replace("Next")` in frame 30, run to frame 90. */
export async function replaceRun(dim: Dim) {
  const world = await openWorld(dim);
  const left = await makeTown(world, "Left", { keepAlive: true, far: false });
  const next = await makeTown(world, "Next", { keepAlive: false, far: false });
  await enter(world, left, next);
  await runTo(world, 30);
  const before = tallies(world, left, 1, 30);
  await world.engine.inject("scenes").replace("Next");
  await runTo(world, 90);
  const leftIds = new Set<EntityId>(left.ids);
  const naming = (list: readonly Heard[]) =>
    list.filter((item) => leftIds.has(item.a) || leftIds.has(item.b)).length;
  const afterExit = (list: readonly Heard[]) => list.filter((item) => item.afterExit).length;
  return {
    leftHeardBefore: before,
    leftAfterExit: { system: afterExit(left.system), actor: afterExit(left.actor) },
    globalNamingLeftAfterExit: naming(world.global.filter((item) => item.frame > 30)),
    nextStarted: tallies(world, next, 31, 90),
    nextNamingLeft: naming(next.system) + naming(next.actor),
    engineErrors: world.errors.length,
  };
}

/** Engine A touches in frame 21; engine B has a ground it never touches; run both to frame 55. */
export async function twoEnginesRun(dim: Dim) {
  const [a, b] = [await openWorld(dim), await openWorld(dim)];
  const townA = await makeTown(a, "Town", { keepAlive: true, far: false });
  const townB = await makeTown(b, "Town", { keepAlive: true, far: true });
  await enter(a, townA);
  await enter(b, townB);
  await Promise.all([runTo(a, 55), runTo(b, 55)]);
  return {
    aSystem: tally(townA.system, 1, 55),
    bSystem: tally(townB.system, 1, 55),
    bActor: tally(townB.actor, 1, 55),
    bGlobal: tally(b.global, 1, 55),
  };
}
