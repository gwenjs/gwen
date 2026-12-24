/** On real wasm, `useActorLookup()` gives the actor of an entity id. */
import { beforeEach, describe, expect, it } from "vitest";
import { GwenError, type EntityId } from "@gwenjs/schema";

import * as actorEntry from "../../src/actor/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorLookup,
  useActorPool,
  type ActorDefinition,
  type ActorLookup,
} from "../../src/actor/index";
import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/engine/types/engine";
import { unpackEntityId } from "../../src/index";
import { defineScene } from "../../src/scene-entry.js";
import { defineComponent, Types } from "../../src/schema";
import { useQuery } from "../../src/system/index";
import { manifestOf } from "../scene/support/scene-nav-harness.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const Body = defineComponent({ name: "LookupBody", schema: { x: Types.f32 } });
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
const Enemy = defineActor(prefab, () => {
  let hp = 3;
  return { kind: "enemy", hit: (n: number) => void (hp -= n), hp: () => hp };
});
const Boss = defineActor(prefab, () => ({ kind: "boss" }));
const GONE = { has: false, got: undefined };
const enemyLookup = (engine: GwenEngine) => engine.run(() => useActorLookup(Enemy));

/** Run `body` on an engine that has `Enemy` and `Boss`, with a lookup of `Enemy`. */
async function withActors(
  body: (handle: RealEngineHandle, enemies: ReturnType<typeof enemyLookup>) => unknown,
): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    for (const actor of [Enemy, Boss]) await handle.engine.use(actor.plugin);
    await body(handle, enemyLookup(handle.engine));
  } finally {
    await handle.dispose();
  }
}

const spawn = (engine: GwenEngine, def: ActorDefinition<void, unknown>): EntityId =>
  engine.run(() => useActor(def).spawn());
const read = (lookup: ActorLookup<unknown>, id: EntityId) => ({
  has: lookup.has(id),
  got: lookup.get(id),
});

/** The code a call throws, and whether its message names `name`. */
function thrownBy(call: () => unknown, name: string): unknown {
  try {
    return { returned: call() };
  } catch (error) {
    if (!(error instanceof GwenError)) return error;
    return { code: error.code, named: error.message.includes(name) };
  }
}

describe("useActorLookup", () => {
  // Fails on an assertion, not on a TypeError, where the composable is absent.
  beforeEach(() => void expect(actorEntry).toHaveProperty("useActorLookup"));

  it("contact hit", () =>
    withActors(async ({ engine }) => {
      const Bullet = defineActor(prefab, () => {
        const enemies = useActorLookup(Enemy);
        return { contact: (other: EntityId) => enemies.get(other)?.hit(1) };
      });
      await engine.use(Bullet.plugin);
      const target = spawn(engine, Enemy);
      spawn(engine, Bullet);

      engine.run(() => useActor(Bullet).get())?.contact(target);

      expect(engine.run(() => useActor(Enemy).get()?.hp())).toBe(2);
    }));

  it("same object", () =>
    withActors(async ({ engine }) => {
      const made: object[] = [];
      const Unit = defineActor(prefab, () => made[made.push({ n: 1 }) - 1]);
      await engine.use(Unit.plugin);
      const units = engine.run(() => useActorLookup(Unit));

      expect(units.get(spawn(engine, Unit))).toBe(made[0]);
    }));

  it("destroyed", () =>
    withActors(({ engine }, enemies) => {
      const [destroyed, despawned] = [spawn(engine, Enemy), spawn(engine, Enemy)];
      const found = [enemies.has(destroyed), enemies.has(despawned)];

      engine.destroyEntity(destroyed);
      engine.run(() => useActor(Enemy)).despawn(despawned);

      const after = [read(enemies, destroyed), read(enemies, despawned)];
      expect({ found, after }).toEqual({ found: [true, true], after: [GONE, GONE] });
    }));

  it("reused slot", () =>
    withActors(({ engine }, enemies) => {
      const first = spawn(engine, Enemy);
      enemies.get(first);
      engine.destroyEntity(first);

      const second = spawn(engine, Enemy);

      const sameSlot = unpackEntityId(second).index === unpackEntityId(first).index;
      const got = { sameSlot, old: read(enemies, first), fresh: enemies.has(second) };
      expect(got).toEqual({ sameSlot: true, old: GONE, fresh: true });
    }));

  it("asleep", () =>
    withActors(async ({ engine, advance }, enemies) => {
      const Pool = defineActorPool(Enemy, { size: 1 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const id = pool.acquire();
      pool.release(id);
      await advance(1, 1 / 60);
      const asleep = read(enemies, id);

      const woken = pool.acquire();

      const got = { asleep, woken, found: enemies.get(id)?.kind };
      expect(got).toEqual({ asleep: GONE, woken: id, found: "enemy" });
    }));

  it("pending", () =>
    withActors(({ engine }, enemies) => {
      engine.addComponent(engine.createEntity(), Body, { x: 0 });
      const loop: { id?: EntityId; inside?: unknown } = {};

      for (const _chunk of engine.run(() => useQuery([Body]))) {
        loop.id = spawn(engine, Enemy);
        loop.inside = read(enemies, loop.id);
        break;
      }

      const after = loop.id === undefined ? undefined : enemies.get(loop.id)?.kind;
      expect({ inside: loop.inside, after }).toEqual({ inside: GONE, after: "enemy" });
    }));

  it("other def", () =>
    withActors(({ engine }, enemies) => {
      spawn(engine, Enemy);

      expect(read(enemies, spawn(engine, Boss))).toEqual(GONE);
    }));

  it("plain entity", () =>
    withActors(({ engine }, enemies) => {
      spawn(engine, Enemy);

      expect(read(enemies, engine.createEntity())).toEqual(GONE);
    }));

  it("two, one, no defs", () =>
    withActors(({ engine }) => {
      const both = engine.run(() => useActorLookup([Enemy, Boss]));
      const one = engine.run(() => useActorLookup([Enemy]));
      const none = engine.run(() => useActorLookup([]));
      const [enemy, boss] = [spawn(engine, Enemy), spawn(engine, Boss)];

      expect({
        both: [both.get(enemy)?.kind, both.get(boss)?.kind, both.has(enemy), both.has(boss)],
        one: [one.get(enemy)?.kind, one.has(boss)],
        none: read(none, enemy),
      }).toEqual({ both: ["enemy", "boss", true, true], one: ["enemy", false], none: GONE });
    }));

  it("no API", () =>
    withActors(async ({ engine }) => {
      const Mute = defineActor(prefab, () => {});
      await engine.use(Mute.plugin);
      const mutes = engine.run(() => useActorLookup(Mute));

      expect(read(mutes, spawn(engine, Mute))).toEqual({ has: true, got: undefined });
    }));

  it("its own engine", () =>
    withActors((a, inA) =>
      withActors((b, inB) => {
        const [idA, idB] = [spawn(a.engine, Enemy), spawn(b.engine, Enemy)];
        inA.get(idA)?.hit(1);
        const hps = () => [inA.get(idA)?.hp(), inB.get(idB)?.hp()];

        const got = {
          sameId: idA === idB,
          none: hps(),
          a: a.engine.run(hps),
          b: b.engine.run(hps),
        };

        expect(got).toEqual({ sameId: true, none: [2, 3], a: [2, 3], b: [2, 3] });
      }),
    ));

  it("installed later", () =>
    withActors(async ({ engine }) => {
      const Late = defineActor(prefab, () => ({ late: true }));
      const lates = engine.run(() => useActorLookup(Late));

      await engine.use(Late.plugin);

      expect(lates.get(spawn(engine, Late))?.late).toBe(true);
    }));

  it("outside an engine", () => {
    const thrown = thrownBy(() => useActorLookup(Enemy), "useActorLookup");

    expect(thrown).toEqual({ code: "CORE:OUTSIDE_ENGINE_CONTEXT", named: true });
  });

  it("scene install", () =>
    withActors(async ({ engine }) => {
      const Unused = defineActor("LookupUnused", prefab, () => ({}));
      const Level = defineScene("LookupLevel", () => void useActorLookup(Unused));

      await startScenes(engine, manifestOf(Level), "LookupLevel");

      const thrown = thrownBy(() => spawn(engine, Unused), "LookupUnused");
      expect(thrown).toEqual({ code: "CORE:ACTOR_PLUGIN_NOT_READY", named: true });
    }));

  it("disposed engine", async () => {
    let ended: { enemies: ReturnType<typeof enemyLookup>; id: EntityId } | undefined;
    let before: boolean | undefined;

    await withActors(({ engine }, enemies) => {
      ended = { enemies, id: spawn(engine, Enemy) };
      before = enemies.has(ended.id);
    });

    const after = ended && read(ended.enemies, ended.id);
    expect({ before, after }).toEqual({ before: true, after: GONE });
  });
});
