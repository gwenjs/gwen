/** On real wasm, `destroyEntity` on the entity of a plain actor runs the actor's `despawn`. */
import { describe, expect, it } from "vitest";
import type { GwenErrorPayload } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { onCleanup, useEngine } from "../../src/index";
import { onUpdate, useQuery } from "../../src/system/index";
import { actorTablesFor } from "../../src/actor/runtime/actor-context";
import {
  defineActor,
  definePrefab,
  onDestroy,
  useActor,
  useChildren,
  useEntityId,
  usePrefab,
} from "../../src/actor/index";
import { startScenes } from "../../src/bootstrap";
import { defineScene } from "../../src/scene-entry";
import { entityIndex } from "../../src/types/entity";
import { defineZone, useZones } from "../../src/zone-entry";
import { createRealEngine } from "./harness.js";

const STEP = 1 / 60;
const Body = defineComponent({
  name: "DestroyEndsActorBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
const boom = new Error("boom");

/** Build a real engine, run `body` on it, then dispose the engine. */
async function withEngine(body: (engine: GwenEngine) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    await body(handle.engine);
  } finally {
    await handle.dispose();
  }
}

/** The callbacks of one actor, by name: each gets the id of the instance that runs it. */
type On = Partial<Record<"destroy" | "cleanup", (self: EntityId) => void>>;

/** An actor that logs `<name> destroy|cleanup <alive>`, then runs `on`. `body` adds to the factory. */
function logged(log: string[], name: string, on: On = {}, body?: () => void) {
  return defineActor(name, prefab, () => {
    const self = useEntityId();
    const engine = useEngine();
    onDestroy(() => {
      log.push(`${name} destroy ${engine.isAlive(self)}`);
      on.destroy?.(self);
    });
    onCleanup(() => {
      log.push(`${name} cleanup ${engine.isAlive(self)}`);
      on.cleanup?.(self);
    });
    body?.();
  });
}

/** Log `entity:destroy` as `gone <name>`, for the ids `names` knows. */
function logGone(engine: GwenEngine, log: string[], names: Map<EntityId, string>): void {
  engine.hooks.hook("entity:destroy", (id) => void log.push(`gone ${names.get(id) ?? "?"}`));
}

const sizes = (engine: GwenEngine): number[] => {
  const { actors, instances, owners, poolRelease } = actorTablesFor(engine);
  return [actors.size, instances.size, owners.size, poolRelease.size];
};

/** What `fn` throws, or `undefined`. */
function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** Run `body` once inside an open chunk loop. */
function inLoop<T>(engine: GwenEngine, body: () => T): T[] {
  const Mark = defineComponent({ name: "DestroyEndsActorLoop", schema: { x: Types.f32 } });
  engine.addComponent(engine.createEntity(), Mark, { x: 0 });
  const out: T[] = [];
  for (const _chunk of engine.run(() => useQuery([Mark]))) out.push(body());
  return out;
}

describe("destroyEntity on an actor", () => {
  it("plain actor", async () => {
    await withEngine(async (engine) => {
      const log: string[] = [];
      const names = new Map<EntityId, string>();
      const Child = logged(log, "child");
      const Parent = logged(log, "parent", {}, () => {
        names.set(useEntityId(), "parent");
        names.set(useChildren().add(Child).entityId, "child");
      });
      await engine.use(Child._plugin);
      await engine.use(Parent._plugin);
      logGone(engine, log, names);
      const things = engine.run(() => usePrefab(prefab));
      const ended = [
        "child destroy true",
        "child cleanup true",
        "gone child",
        "parent destroy true",
        "parent cleanup true",
        "gone parent",
      ];
      const spawn = () => engine.run(() => Parent._plugin.spawn());
      const id = spawn();
      expect([engine.destroyEntity(id), engine.destroyEntity(id), log]).toEqual([
        true,
        false,
        ended,
      ]);
      log.length = 0;
      things.despawn(spawn());
      expect([log, sizes(engine)]).toEqual([ended, [0, 0, 0, 0]]);

      const kept = spawn();
      log.length = 0;
      engine.errors.emit({ level: "fatal", code: "TEST:FATAL", message: "down" });
      expect([thrown(() => engine.destroyEntity(kept)), log]).toEqual([
        expect.objectContaining({ code: "CORE:INVALID_STATE_TRANSITION" }),
        [],
      ]);
    });
    await withEngine((first) =>
      withEngine(async (second) => {
        const log: string[] = [];
        const Actor = defineActor(prefab, () => {
          const engine = useEngine();
          onDestroy(() => void log.push(engine === first ? "first" : "second"));
        });
        await first.use(Actor._plugin);
        await second.use(Actor._plugin);
        const id = first.run(() => Actor._plugin.spawn());
        expect(second.run(() => Actor._plugin.spawn())).toBe(id);
        expect([second.destroyEntity(id), log, first.isAlive(id)]).toEqual([
          true,
          ["second"],
          true,
        ]);
        // The stop ends the actor and its entity: a stopped engine has nothing left to destroy.
        await first.stop();
        expect([first.destroyEntity(id), first.isAlive(id), log]).toEqual([
          false,
          false,
          ["second", "first"],
        ]);
      }),
    );
  });

  it("nothing left", () =>
    withEngine(async (engine) => {
      let updates = 0;
      const Twice = defineActor(prefab, () => {
        const self = useEntityId();
        onUpdate(() => void engine.destroyEntity(self));
        onUpdate(() => void (updates += 1));
      });
      const Child = defineActor(prefab, () => {
        onUpdate(() => void (updates += 1));
      });
      const Parent = defineActor(prefab, () => {
        useChildren().add(Child);
        onUpdate(() => void (updates += 1));
      });
      await engine.use(Twice._plugin);
      await engine.use(Child._plugin);
      await engine.use(Parent._plugin);
      engine.run(() => Twice._plugin.spawn());
      await engine.advance(STEP);
      await engine.advance(STEP);
      expect([updates, sizes(engine)]).toEqual([0, [0, 0, 0, 0]]);
      for (let i = 0; i < 1000; i += 1) {
        engine.destroyEntity(engine.run(() => Parent._plugin.spawn()));
      }
      await engine.advance(STEP);
      const count = engine.run(() => useActor(Parent).count());
      expect([count, updates, sizes(engine)]).toEqual([0, 0, [0, 0, 0, 0]]);
    }));

  it("dead id", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Actor = logged(log, "one");
      await engine.use(Actor._plugin);
      const handle = engine.run(() => useActor(Actor));
      const dead = handle.spawnOnce();
      engine.destroyEntity(dead);
      const next = handle.spawnOnce();
      expect([next === dead, entityIndex(next) === entityIndex(dead)]).toEqual([false, true]);
      log.length = 0;
      handle.despawn(dead);
      expect([log, engine.isAlive(next), handle.count()]).toEqual([[], true, 1]);
    }));

  it("chunk loop", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      let built = 0;
      const Actor = logged(log, "one");
      const Late = defineActor(prefab, () => void (built += 1));
      await engine.use(Actor._plugin);
      await engine.use(Late._plugin);
      const id = engine.run(() => Actor._plugin.spawn());
      const inside = inLoop(engine, () => {
        const ends = [engine.destroyEntity(id), engine.isAlive(id), engine.destroyEntity(id)];
        const late = engine.run(() => Late._plugin.spawn());
        return [...ends, engine.destroyEntity(late), log.length];
      });
      expect(inside).toEqual([[true, true, false, true, 2]]);
      expect([engine.isAlive(id), built, log.length, sizes(engine)]).toEqual([
        false,
        0,
        2,
        [0, 0, 0, 0],
      ]);
    }));

  it("cleanup throws", async () => {
    for (const failing of ["child", "parent"]) {
      await withEngine(async (engine) => {
        const log: string[] = [];
        const ids: EntityId[] = [];
        const fail = (name: string) => () => {
          if (name === failing) throw boom;
        };
        const Child = logged(log, "child", { cleanup: fail("child") });
        const Parent = logged(log, "parent", { cleanup: fail("parent") }, () => {
          ids.push(useEntityId(), useChildren().add(Child).entityId);
        });
        await engine.use(Child._plugin);
        await engine.use(Parent._plugin);
        const id = engine.run(() => Parent._plugin.spawn());
        expect([thrown(() => engine.destroyEntity(id)), log.length]).toEqual([boom, 4]);
        expect([ids.map((one) => engine.isAlive(one)), sizes(engine)]).toEqual([
          [false, false],
          [0, 0, 0, 0],
        ]);
      });
    }
  });

  it("re-entry", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const nested: unknown[] = [];
      const names = new Map<EntityId, string>();
      const again = (self: EntityId): void => {
        nested.push(engine.destroyEntity(self), Actor._plugin.despawn(self));
      };
      const Actor = logged(log, "one", { destroy: again, cleanup: again });
      await engine.use(Actor._plugin);
      logGone(engine, log, names);
      for (const end of [Actor._plugin.despawn, (id: EntityId) => engine.destroyEntity(id)]) {
        log.length = 0;
        nested.length = 0;
        const id = engine.run(() => Actor._plugin.spawn());
        names.set(id, "one");
        end(id);
        expect([log, nested]).toEqual([
          ["one destroy true", "one cleanup true", "gone one"],
          [false, undefined, false, undefined],
        ]);
      }
    }));

  it("child ends parent", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const nested: boolean[] = [];
      const names = new Map<EntityId, string>();
      const roots: EntityId[] = [];
      const endRoot = (): void => {
        for (const root of roots) {
          nested.push(engine.destroyEntity(root));
          Root._plugin.despawn(root);
        }
      };
      const Child = logged(log, "child", { destroy: endRoot, cleanup: endRoot });
      const Root = logged(log, "root", {}, () => {
        names.set(useEntityId(), "root");
        names.set(useChildren().add(Child).entityId, "child");
      });
      await engine.use(Child._plugin);
      await engine.use(Root._plugin);
      logGone(engine, log, names);
      const root = engine.run(() => Root._plugin.spawn());
      roots.push(root);
      engine.destroyEntity(root);
      expect([nested, log]).toEqual([
        [false, false],
        [
          "child destroy true",
          "child cleanup true",
          "gone child",
          "root destroy true",
          "root cleanup true",
          "gone root",
        ],
      ]);
    }));

  it("zone release", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const errors: GwenErrorPayload[] = [];
      const focus = { x: 0, y: 0 };
      const Bad = logged(log, "bad", {
        cleanup: () => {
          throw boom;
        },
      });
      const Good = logged(log, "good");
      await engine.use(Bad._plugin);
      await engine.use(Good._plugin);
      const Zone = defineZone("destroy-zone", {
        area: { x: 0, y: 0, width: 10, height: 10 },
        setup() {
          Bad._plugin.spawn();
          Good._plugin.spawn();
        },
      });
      const World = defineScene("destroy-world", () => {
        useZones([Zone], { focus: () => focus, loadDistance: 50 });
      });
      engine.errors.on((event) => void errors.push(event));
      await startScenes(engine, (registry) => void registry.register(World), World.sceneName);
      for (let frame = 0; frame < 4; frame += 1) await engine.advance(STEP);
      focus.x = 5000;
      for (let frame = 0; frame < 4; frame += 1) await engine.advance(STEP);
      expect([log, errors.map((event) => [event.code, event.error]), sizes(engine)]).toEqual([
        ["bad destroy true", "bad cleanup true", "good destroy true", "good cleanup true"],
        [["CORE:ZONE_UNLOAD_FAILED", boom]],
        [0, 0, 0, 0],
      ]);
    }));
});
