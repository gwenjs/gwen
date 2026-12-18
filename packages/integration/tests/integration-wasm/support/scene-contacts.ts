/**
 * Shared set-up of the scene contact tests (2D and 3D): a real engine on 60 Hz, a `Town` scene
 * with a ball that falls onto a ground, and the three listeners of a contact: the global
 * `physics:collision` hook, a scene system (`useHook`) and the `onContact` of the ball actor.
 */
import { Types, type EntityId } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import type { SceneFactory } from "#gwen/scene";
import { defineActor, definePrefab, useActor, useEntityId } from "#gwen/actor";
import { defineComponent, useHook } from "#gwen/core";
import { defineSystem } from "#gwen/system";
import { defineScene, onExit, useSystem } from "#gwen/scene";
import { createRealEngine, setEntityDormant, type RealEngineHandle } from "@gwenjs/core/testing";
import { runScenes } from "../../fixtures/scene-driver/index";

export const STEP = 1 / 60;
export const ONE = { started: 1, stopped: 0 };
export const NONE = { started: 0, stopped: 0 };

/** A contact as a listener gets it. */
export interface Contact {
  readonly entityA: EntityId;
  readonly entityB: EntityId;
  readonly started: boolean;
}

/** One contact a listener heard, with the frame it heard it in. */
export interface Heard {
  readonly frame: number;
  readonly started: boolean;
  readonly a: EntityId;
  readonly b: EntityId;
  /** The scene of the listener had run its `onExit` when it heard this. */
  readonly afterExit: boolean;
}

/** What differs between the 2D and the 3D world. */
export interface Dim {
  readonly variant: "physics2d" | "physics3d";
  install(handle: RealEngineHandle): Promise<void>;
  /** In the ball actor: a dynamic ball, no gravity, falling toward the ground at speed 10. */
  ballBody(): void;
  /** In the ground actor: a fixed ground the ball touches at frame 21, or one it never touches. */
  groundBody(far: boolean): void;
  /** In the ball actor: register `listener` as the `onContact` of the actor. */
  onContact(listener: (contact: Contact) => void): void;
  /** Move the ball 5 units away from the ground and stop it. */
  moveAway(handle: RealEngineHandle, ball: EntityId): void;
}

/** One scene of a world: its ids and what its system and its actor heard. */
export interface Town {
  readonly name: string;
  readonly scene: SceneFactory;
  readonly system: Heard[];
  readonly actor: Heard[];
  /** The ball, then the ground, once the scene has been entered. */
  readonly ids: EntityId[];
  /** `exited` turns true when the `onExit` of the scene runs. */
  readonly flags: { exited: boolean };
}

export interface World {
  readonly handle: RealEngineHandle;
  readonly engine: GwenEngine;
  readonly dim: Dim;
  /** Everything the global `physics:collision` hook heard. */
  readonly global: Heard[];
  readonly errors: unknown[];
  frame: number;
  /** Actions that run after the physics step of a frame, before the contacts are dispatched. */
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

/** Stop every world a test opened. Call it in `afterEach`. */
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
    // A world that was not handed to the test is released here; the others by `closeWorlds`.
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

/**
 * A scene `name` with a ball, a ground, a system and the `onContact` of the ball. A `far` ground
 * is never touched. `keepAlive` makes the scene sleep its entities when it is left by a `push`.
 */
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
    ids.push(useEntityId());
    world.dim.ballBody();
    world.dim.onContact((contact) => void actor.push(heard(world, contact, flags.exited)));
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
      useActor(Ball).spawn();
      useActor(Ground).spawn();
      onExit(() => {
        flags.exited = true;
      });
    },
    { keepAlive: options.keepAlive },
  );
  return { name, scene, system, actor, ids, flags };
}

/** Register `towns` on the engine and enter the first one. */
export async function enter(world: World, ...towns: Town[]): Promise<void> {
  const first = towns[0];
  if (first === undefined) return;
  await runScenes(
    world.engine,
    towns.map((town) => town.scene),
    first.name,
  );
}

/** Advance until frame `last` (frames count from 1). */
export async function runTo(world: World, last: number): Promise<void> {
  while (world.frame < last) {
    world.frame += 1;
    await world.handle.advance(1, STEP);
  }
}

/** Run `action` after the physics step of `frame`, before its contacts are dispatched. */
export function afterStep(world: World, frame: number, action: () => void): void {
  const actions = world.after.get(frame) ?? [];
  actions.push(action);
  world.after.set(frame, actions);
}

/** Sleep (`dormant`) or wake the body of `id`, as the scene runtime does. */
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

/** The tally of the three listeners of `town`, in a fixed shape. */
export function tallies(
  world: World,
  town: Town,
  from: number,
  to: number,
): Record<"global" | "system" | "actor", Count> {
  return {
    global: tally(world.global, from, to),
    system: tally(town.system, from, to),
    actor: tally(town.actor, from, to),
  };
}

/**
 * A contact delivered in frame 21, then the ball sleeps from frame 30 and wakes in frame 35 (`away`
 * moves it off the ground at the wake), run to frame 60.
 */
export async function sleepAfterContact(
  dim: Dim,
  away: boolean,
): Promise<{ world: World; town: Town }> {
  const world = await openWorld(dim);
  const town = await makeTown(world, "Town", { keepAlive: true, far: false });
  await enter(world, town);
  const [ball] = town.ids;
  if (ball === undefined) throw new Error("the ball was not spawned");
  afterStep(world, 30, () => setDormant(world, ball, true));
  afterStep(world, 35, () => {
    setDormant(world, ball, false);
    if (away) dim.moveAway(world.handle, ball);
  });
  await runTo(world, 60);
  return { world, town };
}
