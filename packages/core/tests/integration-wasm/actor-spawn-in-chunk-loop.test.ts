/** On real wasm, an actor spawned inside an open chunk loop runs its factory once the entity exists. */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/types/entity.js";
import type { GwenEngine, GwenPlugin } from "../../src/engine/engine-types";
import { ActorErrorCodes } from "../../src/engine/engine-errors";
import { entityIndex } from "../../src/internal.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  onStart,
  useActor,
  useActorPool,
  useChildren,
  useTransform,
  useTransform3D,
  type ChildrenHandle,
} from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import {
  createRealEngine,
  type CreateRealEngineOptions,
  type RealEngineHandle,
} from "./harness.js";
import "../../../physics2d/src/augment";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import { useDynamicBody } from "../../../physics2d/src/composables/use-dynamic-body";
import type { Physics2DAPI } from "../../../physics2d/src/types";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const Marker = defineComponent({
  name: "SpawnInLoopMarker",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const Body = defineComponent({
  name: "SpawnInLoopBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

type ActorDef = Parameters<typeof useActor>[0];

/** What `body` returned and threw inside the loop, and what the end of the loop threw. */
interface LoopRun<T> {
  inside: T | undefined;
  thrown: unknown;
  leave: unknown;
}

/** Open one chunk loop on `engine`, run `body` in it, then close the loop. */
function withOpenLoop<T>(engine: GwenEngine, body: () => T): LoopRun<T> {
  engine.addComponent(engine.createEntity(), Marker, { x: 0 });
  const query = engine.run(() => useQuery([Marker]));
  const run: LoopRun<T> = { inside: undefined, thrown: undefined, leave: undefined };
  try {
    for (const _chunk of query) {
      try {
        run.inside = body();
      } catch (error) {
        run.thrown = error;
      }
      break;
    }
  } catch (error) {
    run.leave = error;
  }
  return run;
}

function spawnInLoop(
  engine: GwenEngine,
  def: ReturnType<typeof actorRunning | typeof actorThrowing>,
): LoopRun<EntityId> {
  return withOpenLoop(engine, () => engine.run(() => useActor(def).spawn()));
}

function codeOf(error: unknown): unknown {
  if (error === undefined) return undefined;
  if (typeof error === "object" && error !== null && "code" in error) return error.code;
  return String(error);
}

function errorsOf(run: LoopRun<unknown>): unknown[] {
  return [codeOf(run.thrown), codeOf(run.leave)];
}

function messageOf(error: unknown): unknown {
  return error instanceof Error ? error.message : error;
}

function reportedBy(error: unknown): unknown[] {
  return error instanceof AggregateError ? error.errors.map(messageOf) : [];
}

function defined<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing value");
  return value;
}

/** Build a real engine, run `body` on it, then dispose the engine. */
async function withEngine(
  body: (engine: GwenEngine, handle: RealEngineHandle) => Promise<void>,
  variant: CreateRealEngineOptions["variant"] = "light",
): Promise<void> {
  const handle = await createRealEngine({ variant, maxEntities: 64 });
  try {
    await body(handle.engine, handle);
  } finally {
    await handle.dispose();
  }
}

function withTwoEngines(body: (first: GwenEngine, second: GwenEngine) => Promise<void>) {
  return withEngine((first) => withEngine((second) => body(first, second)));
}

/** An actor with no API whose factory runs `body`. */
function actorRunning(body: () => void) {
  return defineActor(prefab, () => {
    body();
    return {};
  });
}

function actorThrowing(message: string) {
  return defineActor(prefab, (): object => {
    throw new Error(message);
  });
}

async function install(engine: GwenEngine, ...defs: { readonly _plugin: GwenPlugin }[]) {
  for (const def of defs) await engine.use(def._plugin);
}

function countOf(engine: GwenEngine, def: ActorDef): number {
  return engine.run(() => useActor(def).count());
}

describe("an actor spawned inside a chunk loop", () => {
  it("useTransform3D in the factory stores a node on a live entity", () =>
    withEngine(async (engine, handle) => {
      const Actor = actorRunning(() => useTransform3D());
      await install(engine, Actor);
      const run = spawnInLoop(engine, Actor);
      expect(errorsOf(run)).toEqual([undefined, undefined]);
      const id = defined(run.inside);
      const wasm = handle.bridge.engine();
      expect([engine.isAlive(id), wasm.transform3d_has(entityIndex(id))]).toEqual([true, true]);
    }));

  it("useTransform in the factory stores a 2D node on a live entity", () =>
    withEngine(async (engine, handle) => {
      const Actor = actorRunning(() => useTransform());
      await install(engine, Actor);
      const run = spawnInLoop(engine, Actor);
      expect(errorsOf(run)).toEqual([undefined, undefined]);
      const id = defined(run.inside);
      expect(handle.bridge.engine().has_entity_transform(entityIndex(id))).toBe(true);
    }));

  it("the factory and onStart run once, after the loop ends", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Actor = actorRunning(() => {
        log.push("factory");
        onStart(() => log.push("start"));
      });
      await install(engine, Actor);
      const run = withOpenLoop(engine, () => {
        engine.run(() => useActor(Actor).spawn());
        return [...log];
      });
      expect([run.inside, log]).toEqual([[], ["factory", "start"]]);
    }));

  it("the first acquire of a pool gets a live entity in the factory", () =>
    withEngine(async (engine, handle) => {
      const Actor = actorRunning(() => useTransform3D());
      await install(engine, Actor);
      const Pool = defineActorPool(Actor, { size: 2 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const run = withOpenLoop(engine, () => engine.run(() => pool.acquire()));
      expect(errorsOf(run)).toEqual([undefined, undefined]);
      const id = defined(run.inside);
      expect(handle.bridge.engine().transform3d_has(entityIndex(id))).toBe(true);
    }));

  it("a first acquire whose factory throws in a loop frees its pool slot", () =>
    withEngine(async (engine) => {
      let fail = true;
      const Actor = actorRunning(() => {
        if (fail) throw new Error("boom");
      });
      await install(engine, Actor);
      const Pool = defineActorPool(Actor, { size: 1 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const run = withOpenLoop(engine, () => engine.run(() => pool.acquire()));
      fail = false;
      expect([messageOf(run.leave), pool.stats().active]).toEqual(["boom", 0]);
      expect(engine.isAlive(engine.run(() => pool.acquire()))).toBe(true);
    }));

  it("a 2D body added by the factory exists once the loop ends", () =>
    withEngine(async (engine) => {
      const Actor = actorRunning(() => useDynamicBody());
      await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
      await install(engine, Actor);
      const run = spawnInLoop(engine, Actor);
      expect(errorsOf(run)).toEqual([undefined, undefined]);
      const id = defined(run.inside);
      expect(engine.inject("physics2d").getPosition(id)).toEqual({ x: 0, y: 0, rotation: 0 });
    }, "physics2d"));

  it("a despawn before the loop ends skips the factory and leaves no entity", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Actor = actorRunning(() => {
        log.push("factory");
        onDestroy(() => log.push("destroy"));
      });
      await install(engine, Actor);
      const before = engine.getStats().entityCount;
      const run = withOpenLoop(engine, () =>
        engine.run(() => {
          const actors = useActor(Actor);
          const id = actors.spawn();
          actors.despawn(id);
          return id;
        }),
      );
      const id = defined(run.inside);
      expect([log, countOf(engine, Actor), engine.isAlive(id)]).toEqual([[], 0, false]);
      expect(engine.getStats().entityCount).toBe(before + 1);
    }));

  it("a factory that throws is reported when the loop ends and the other spawns still land", () =>
    withEngine(async (engine) => {
      let goodRuns = 0;
      const Bad = actorThrowing("factory boom");
      const Good = actorRunning(() => (goodRuns += 1));
      await install(engine, Bad, Good);
      const before = engine.getStats().entityCount;
      const run = withOpenLoop(engine, () =>
        engine.run(() => {
          useActor(Bad).spawn();
          useActor(Good).spawn();
        }),
      );
      const counts = [countOf(engine, Bad), countOf(engine, Good), goodRuns];
      const added = engine.getStats().entityCount - before;
      expect([messageOf(run.leave), counts, added]).toEqual(["factory boom", [0, 1, 1], 2]);
    }));

  it("two factories that throw are both reported when the loop ends", () =>
    withEngine(async (engine) => {
      const First = actorThrowing("first boom");
      const Second = actorThrowing("second boom");
      await install(engine, First, Second);
      const run = withOpenLoop(engine, () =>
        engine.run(() => {
          useActor(First).spawn();
          useActor(Second).spawn();
        }),
      );
      expect([messageOf(run.leave), reportedBy(run.leave)]).toEqual([
        "Several deferred ops failed",
        ["first boom", "second boom"],
      ]);
    }));

  it("a destroy hook failure and a factory failure in one loop are both reported", () =>
    withEngine(async (engine) => {
      const target = engine.createEntity();
      engine.hooks.hook("entity:destroy", (id) => {
        if (id === target) throw new Error("destroy boom");
      });
      const Bad = actorThrowing("factory boom");
      await install(engine, Bad);
      const run = withOpenLoop(engine, () => {
        engine.destroyEntity(target);
        engine.run(() => useActor(Bad).spawn());
      });
      expect([messageOf(run.leave), reportedBy(run.leave)]).toEqual([
        "Several deferred ops failed",
        ["destroy boom", "factory boom"],
      ]);
    }));

  it("an actor on two engines whose factory throws in a loop is despawned from the loop engine", () =>
    withTwoEngines(async (engine, second) => {
      const Bad = actorThrowing("factory boom");
      await install(engine, Bad);
      await install(second, Bad);
      const run = spawnInLoop(engine, Bad);
      expect(messageOf(run.thrown)).toBeUndefined();
      const id = defined(run.inside);
      expect([messageOf(run.leave), engine.isAlive(id), countOf(engine, Bad)]).toEqual([
        "factory boom",
        false,
        0,
      ]);
    }));

  it("two engines: the engine with no open loop runs its factory at once", () =>
    withTwoEngines(async (engine1, engine2) => {
      const runs = { first: 0, second: 0 };
      const OnFirst = actorRunning(() => (runs.first += 1));
      const OnSecond = actorRunning(() => (runs.second += 1));
      await install(engine1, OnFirst);
      await install(engine2, OnSecond);
      const run = withOpenLoop(engine1, () => {
        engine1.run(() => useActor(OnFirst).spawn());
        engine2.run(() => useActor(OnSecond).spawn());
        return { ...runs };
      });
      expect([run.inside, runs]).toEqual([
        { first: 0, second: 1 },
        { first: 1, second: 1 },
      ]);
    }));

  it("a child added by the factory of a deferred parent is owned by it and goes with it", () =>
    withEngine(async (engine, handle) => {
      const childIds: EntityId[] = [];
      const Child = actorRunning(() => useTransform3D());
      const Parent = actorRunning(() => childIds.push(useChildren().add(Child).entityId));
      await install(engine, Child, Parent);
      const run = spawnInLoop(engine, Parent);
      expect(errorsOf(run)).toEqual([undefined, undefined]);
      const childId = defined(childIds[0]);
      expect(handle.bridge.engine().transform3d_has(entityIndex(childId))).toBe(true);
      const parentId = defined(run.inside);
      engine.run(() => useActor(Parent).despawn(parentId));
      expect([countOf(engine, Child), engine.isAlive(childId)]).toEqual([0, false]);
    }));

  it("a child added by the factory of a deferred parent cannot adopt that parent", () =>
    withEngine(async (engine) => {
      let childKids: ChildrenHandle | undefined;
      const Child = actorRunning(() => {
        useTransform3D();
        childKids = useChildren();
      });
      const Parent = actorRunning(() => useChildren().add(Child));
      await install(engine, Child, Parent);
      const run = spawnInLoop(engine, Parent);
      let adoptCode: unknown = "no child";
      const parentId = run.inside;
      if (childKids !== undefined && parentId !== undefined) {
        const parentHandle = { entityId: parentId, api: {}, moveTo() {}, despawn() {} };
        try {
          childKids.adopt(parentHandle);
          adoptCode = "adopted";
        } catch (error) {
          adoptCode = codeOf(error);
        }
      }
      expect([...errorsOf(run), adoptCode]).toEqual([
        undefined,
        undefined,
        ActorErrorCodes.CIRCULAR_OWNERSHIP,
      ]);
    }));
});
