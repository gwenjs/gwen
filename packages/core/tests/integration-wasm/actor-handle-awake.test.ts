/** On real wasm, a `useActor()` handle skips the actors a pool released. */
import { describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import { GwenError, type EntityId, type IGwenScope } from "@gwenjs/schema";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  useActor,
  useActorPool,
  type ActorHandle,
  type ActorPool,
} from "../../src/actor/index";
import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { defineComponent, Types } from "../../src/schema";
import { manifestOf, navigatorOf } from "../scene/support/scene-nav-harness.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Body = defineComponent({
  name: "HandleAwakeBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

interface Named {
  name: string;
}

interface Unit {
  who(): string;
  tag(): string;
}

/** An actor whose api gives its name, and a pool of 2 of it. */
function unitPool() {
  const destroyed: string[] = [];
  const scopes: IGwenScope[] = [];
  const Actor = defineActor(prefab, (props: Named): Unit => {
    const scope = getCurrentScope();
    if (scope !== null) scopes.push(scope);
    onDestroy(() => void destroyed.push(props.name));
    return { who: () => props.name, tag: () => `#${props.name}` };
  });
  return { Actor, Pool: defineActorPool(Actor, { size: 2 }), destroyed, scopes };
}

type Definitions = ReturnType<typeof unitPool>;
type Units = ActorHandle<Named, Unit> & Unit;

interface World {
  handle: RealEngineHandle;
  pool: ActorPool<Named, Unit>;
  units: Units;
}

async function install(handle: RealEngineHandle, { Actor, Pool }: Definitions): Promise<World> {
  await handle.advance(0, STEP);
  await handle.engine.use(Actor._plugin);
  await handle.engine.use(Pool.plugin);
  const pool = handle.engine.run(() => useActorPool(Pool));
  const units = handle.engine.run(() => useActor(Actor));
  return { handle, pool, units };
}

async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

async function withUnits(body: (world: World, made: Definitions) => Promise<void>): Promise<void> {
  const made = unitPool();
  await withEngine(async (handle) => body(await install(handle, made), made));
}

/** Acquire the actors `first` and `second`, in that order. */
function acquireTwo(pool: ActorPool<Named, Unit>): [EntityId, EntityId] {
  return [pool.acquire({ name: "first" }), pool.acquire({ name: "second" })];
}

/** Release `id` and run the frame that applies it. */
async function sleep(world: World, id: EntityId): Promise<void> {
  world.pool.release(id);
  await world.handle.advance(1, STEP);
}

/** What the four readers of a handle give. */
function read(units: Units) {
  return {
    count: units.count(),
    get: units.get()?.who(),
    all: units.getAll().map((unit) => unit.who()),
    iterated: [...units].map((unit) => unit.who()),
  };
}

const NONE = { count: 0, get: undefined, all: [], iterated: [] };
const BOTH = { count: 2, get: "first", all: ["first", "second"], iterated: ["first", "second"] };
const SECOND = { count: 1, get: "second", all: ["second"], iterated: ["second"] };
const NO_LIVE = "CORE:ACTOR_NO_LIVE_INSTANCE";

/** The error code a call throws, or what it returns. */
function outcomeOf(call: () => string): string {
  try {
    return call();
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
}

describe("a useActor() handle and a sleeping pooled actor", () => {
  it("readers skip the released first actor", async () => {
    await withUnits(async (world) => {
      const [first] = acquireTwo(world.pool);

      await sleep(world, first);

      expect(read(world.units)).toEqual(SECOND);
    });
  });

  it("reads none, all, then nothing once all sleep", async () => {
    await withUnits(async (world) => {
      const none = read(world.units);
      const [first, second] = acquireTwo(world.pool);
      await world.handle.advance(1, STEP);
      const all = read(world.units);
      world.pool.release(first);
      await sleep(world, second);

      expect({ none, all, asleep: read(world.units) }).toEqual({
        none: NONE,
        all: BOTH,
        asleep: NONE,
      });
    });
  });

  it("an acquired again actor is listed again", async () => {
    await withUnits(async (world) => {
      const [first] = acquireTwo(world.pool);
      await sleep(world, first);
      const asleep = read(world.units);

      world.pool.acquire({ name: "unused" });

      expect({ asleep, awake: read(world.units) }).toEqual({ asleep: SECOND, awake: BOTH });
    });
  });

  it("a release counts once the frame ends", async () => {
    await withUnits(async (world) => {
      const [first] = acquireTwo(world.pool);

      world.pool.release(first);
      const before = read(world.units);
      await world.handle.advance(1, STEP);

      expect({ before, after: read(world.units) }).toEqual({ before: BOTH, after: SECOND });
    });
  });

  it("a cached method leaves a released actor", async () => {
    await withUnits(async (world) => {
      const [first] = acquireTwo(world.pool);
      const awake = world.units.who();
      world.pool.release(first);
      const released = world.units.who();

      await world.handle.advance(1, STEP);

      expect([awake, released, world.units.who(), world.units.tag()]).toEqual([
        "first",
        "first",
        "second",
        "#second",
      ]);
    });
  });

  it("a cached method returns to a woken actor", async () => {
    await withUnits(async (world) => {
      const [first] = acquireTwo(world.pool);
      await sleep(world, first);
      const asleep = world.units.who();

      world.pool.acquire({ name: "unused" });

      expect([asleep, world.units.who()]).toEqual(["second", "first"]);
    });
  });

  it("a cached method leaves an actor ended elsewhere", async () => {
    await withUnits(async (world, { Actor }) => {
      const [first] = acquireTwo(world.pool);
      const other = world.handle.engine.run(() => useActor(Actor));
      const awake = world.units.who();

      other.despawn(first);
      const despawned = world.units.who();
      world.pool.destroyAll();
      world.pool.acquire({ name: "third" });

      expect([awake, despawned, world.units.who()]).toEqual(["first", "second", "third"]);
    });
  });

  it("a method throws when no actor is awake", async () => {
    await withUnits(async (world) => {
      const { units } = world;
      const [first, second] = acquireTwo(world.pool);
      units.who();
      world.pool.release(first);
      await sleep(world, second);
      const asleep = [outcomeOf(() => units.who()), outcomeOf(() => units.tag())];

      world.pool.acquire({ name: "unused" });
      units.who();
      world.pool.destroyAll();

      expect({ asleep, destroyed: outcomeOf(() => units.who()) }).toEqual({
        asleep: [NO_LIVE, NO_LIVE],
        destroyed: NO_LIVE,
      });
    });
  });

  it("despawnAll ends the actors count skips", async () => {
    await withUnits(async (world, { destroyed }) => {
      const [first] = acquireTwo(world.pool);
      await sleep(world, first);
      const counted = world.units.count();

      world.units.despawnAll();

      expect({ counted, destroyed, left: world.units.count() }).toEqual({
        counted: 1,
        destroyed: ["first", "second"],
        left: 0,
      });
    });
  });

  it("a covered scene actor counts, a released one does not", async () => {
    const { Actor, Pool, scopes } = unitPool();
    await withEngine(async (handle) => {
      const { engine } = handle;
      await handle.advance(0, STEP);
      await engine.use(Actor._plugin);
      await engine.use(Pool.plugin);
      const kept: { pool?: ActorPool<Named, Unit>; units?: Units; first?: EntityId } = {};
      const Level = defineScene("Level", () => {
        const pool = useActorPool(Pool);
        kept.pool = pool;
        kept.units = useActor(Actor);
        onEnter(() => void ([kept.first] = acquireTwo(pool)));
      });
      const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
      await startScenes(engine, manifestOf(Level, Pause), "Level");
      const { pool, units, first } = kept;
      if (!pool || !units || first === undefined) throw new Error("the scene did not enter");

      await navigatorOf(engine).push("Pause");
      const states = scopes.map((scope) => scope.state);
      const covered = read(units);
      pool.release(first);
      await handle.advance(1, STEP);

      expect({ states, covered, released: read(units) }).toEqual({
        states: ["covered", "covered"],
        covered: BOTH,
        released: SECOND,
      });
    });
  });

  it("a release stays on its engine", async () => {
    const made = unitPool();
    await withEngine(async (handleA) => {
      await withEngine(async (handleB) => {
        const a = await install(handleA, made);
        const b = await install(handleB, made);
        const [firstInA] = a.handle.engine.run(() => acquireTwo(a.pool));
        b.handle.engine.run(() => acquireTwo(b.pool));

        a.handle.engine.run(() => a.pool.release(firstInA));
        await a.handle.advance(1, STEP);
        await b.handle.advance(1, STEP);

        expect({
          a: a.handle.engine.run(() => read(a.units)),
          b: b.handle.engine.run(() => read(b.units)),
          method: [a.units.who(), b.units.who()],
        }).toEqual({ a: SECOND, b: BOTH, method: ["second", "first"] });
      });
    });
  });
});
