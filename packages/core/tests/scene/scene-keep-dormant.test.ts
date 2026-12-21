/** @file A keepAlive scene puts the entities it owns to sleep and wakes them with it. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
} from "../../src/actor/index.js";
import type { ActorPool } from "../../src/actor/index.js";
import { isEntityDormant } from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("KeepDormantHp"), defaults: { value: 1 } }]);

/** The dormant flag of each id, in order. */
function flags(engine: GwenEngine, ids: readonly EntityId[]): boolean[] {
  return ids.map((id) => isEntityDormant(engine, id));
}

/** What a `scene:sleep` or `scene:wake` listener heard: the scene, and the entities it named. */
interface Told {
  scene: string;
  ids: EntityId[];
}

/** Record `scene:sleep` and `scene:wake` of `engine`. */
function listen(engine: GwenEngine): { slept: Told[]; woke: Told[] } {
  const told = { slept: [] as Told[], woke: [] as Told[] };
  engine.hooks.hook("scene:sleep", (scene, ids) => void told.slept.push({ scene, ids: [...ids] }));
  engine.hooks.hook("scene:wake", (scene, ids) => void told.woke.push({ scene, ids: [...ids] }));
  return told;
}

/** Sorted copy, so two sets of ids compare whatever their order. */
function sorted(ids: readonly EntityId[]): EntityId[] {
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

describe("keepAlive dormancy", () => {
  it("factory and onEnter entities sleep and wake with Town", async () => {
    const engine = await boot();
    const told = listen(engine);
    const Thing = defineActor("KeepDormantThingA", Prefab, () => {});
    await engine.use(Thing._plugin);
    const ids: EntityId[] = [];
    const Town = defineScene(
      "Town",
      () => {
        const thing = useActor(Thing);
        onEnter((_params, info) => {
          if (info?.fresh === true) ids.push(thing.spawn(), thing.spawn());
        });
      },
      { keepAlive: true },
    );
    await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
    const navigator = navigatorOf(engine);
    const awake = flags(engine, ids);

    await navigator.push("House");
    const asleep = flags(engine, ids);
    await navigator.back();

    expect({
      awake,
      asleep,
      woken: flags(engine, ids),
      slept: told.slept.map((t) => [t.scene, sorted(t.ids)]),
      woke: told.woke.map((t) => [t.scene, sorted(t.ids)]),
    }).toEqual({
      awake: [false, false],
      asleep: [true, true],
      woken: [false, false],
      slept: [["Town", sorted(ids)]],
      woke: [["Town", sorted(ids)]],
    });
  });

  it("entities born in a scene system and actor handler sleep", async () => {
    const engine = await boot();
    const Spawnee = defineActor("KeepDormantSpawneeB", Prefab, () => {});
    const born: EntityId[] = [];
    let spawnFromActor: () => EntityId = () => {
      throw new Error("the host actor never ran its factory");
    };
    const Host = defineActor("KeepDormantHostB", Prefab, () => {
      const spawnee = useActor(Spawnee);
      spawnFromActor = () => spawnee.spawn();
      onUpdate(() => {
        if (born.length < 2) born.push(spawnFromActor());
      });
    });
    await engine.use(Spawnee._plugin);
    await engine.use(Host._plugin);
    const Sys = defineSystem("KeepDormantSysB", () => {
      const spawnee = useActor(Spawnee);
      onUpdate(() => {
        if (born.length < 1) born.push(spawnee.spawn());
      });
    });
    const Town = defineScene(
      "Town",
      () => {
        useSystem(Sys());
        const host = useActor(Host);
        onEnter(() => void host.spawn());
      },
      { keepAlive: true },
    );
    await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
    await engine.advance(1 / 60);
    await engine.advance(1 / 60);
    const awake = flags(engine, born);

    await navigatorOf(engine).push("House");

    expect({ awake, asleep: flags(engine, born) }).toEqual({
      awake: [false, false],
      asleep: [true, true],
    });
  });

  it("a released pool slot stays dormant after the wake", async () => {
    const engine = await boot();
    const told = listen(engine);
    const Thing = defineActor("KeepDormantThingC", Prefab, () => {});
    const Unit = defineActor("KeepDormantUnitC", Prefab, () => {});
    const UnitPool = defineActorPool(Unit, { size: 2 });
    await engine.use(Thing._plugin);
    await engine.use(Unit._plugin);
    await engine.use(UnitPool.plugin);
    const ids: { slot: EntityId[]; live: EntityId[] } = { slot: [], live: [] };
    const Town = defineScene(
      "Town",
      () => {
        const pool: ActorPool<void, unknown> = useActorPool(UnitPool);
        const thing = useActor(Thing);
        onEnter((_params, info) => {
          if (info?.fresh !== true) return;
          const slot = pool.acquire();
          ids.slot.push(slot);
          pool.release(slot);
          ids.live.push(thing.spawn());
        });
      },
      { keepAlive: true },
    );
    await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
    await engine.advance(1 / 60);
    const navigator = navigatorOf(engine);
    const both = [...ids.slot, ...ids.live];
    const released = flags(engine, both);

    await navigator.push("House");
    const asleep = flags(engine, both);
    await navigator.back();

    expect({
      released,
      asleep,
      woken: flags(engine, both),
      slept: told.slept.map((t) => t.ids),
      woke: told.woke.map((t) => t.ids),
    }).toEqual({
      released: [true, false],
      asleep: [true, true],
      woken: [true, false],
      slept: [ids.live],
      woke: [ids.live],
    });
  });

  it("a global system entity stays awake and entities after an await sleep", async () => {
    const engine = await boot();
    const Thing = defineActor("KeepDormantThingD", Prefab, () => {});
    await engine.use(Thing._plugin);
    const global: EntityId[] = [];
    const Global = defineSystem("KeepDormantGlobalD", () => {
      const thing = useActor(Thing);
      onUpdate(() => void global.push(thing.spawn()));
    });
    await engine.use(Global());
    const fromPlugin: EntityId[] = [];
    await engine.use({
      name: "KeepDormantPluginD",
      setup(host) {
        const thing = useActor(Thing);
        host.hooks.hook("engine:update", () => void fromPlugin.push(thing.spawn()));
      },
    });
    const fromActor: EntityId[] = [];
    const Ticker = defineActor("KeepDormantTickerD", Prefab, () => {
      const thing = useActor(Thing);
      onUpdate(() => void fromActor.push(thing.spawn()));
    });
    await engine.use(Ticker._plugin);
    Ticker._plugin.spawn();
    const late: EntityId[] = [];
    const Town = defineScene(
      "Town",
      () => {
        const thing = useActor(Thing);
        onEnter(async () => {
          await Promise.resolve();
          late.push(thing.spawn());
          await Promise.resolve();
          late.push(thing.spawn());
        });
      },
      { keepAlive: true },
    );
    await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
    await engine.advance(1 / 60);
    await engine.advance(1 / 60);

    await navigatorOf(engine).push("House");

    expect({
      global: flags(engine, global),
      plugin: flags(engine, fromPlugin.slice(0, 2)),
      actor: flags(engine, fromActor.slice(0, 2)),
      late: flags(engine, late),
    }).toEqual({
      global: [false, false],
      plugin: [false, false],
      actor: [false, false],
      late: [true, true],
    });
  });

  it.runIf(__GWEN_DEV__)("the spawn listener lives only while a keepAlive scene does", async () => {
    const engine = await boot();
    const intro = engine.tryInject("introspection");
    expect(intro).toBeDefined();
    const listeners = (): number =>
      intro?.hooks().find((row) => row.name === "entity:spawn")?.count ?? 0;
    const Town = defineScene("Town", () => {}, { keepAlive: true });
    const before = listeners();
    await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
    const navigator = navigatorOf(engine);
    const whileTown = listeners();

    await navigator.push("House");
    const whileAsleep = listeners();
    await navigator.replace("House", undefined, { clearHistory: true });

    expect({ before, whileTown, whileAsleep, afterTown: listeners() }).toEqual({
      before: 0,
      whileTown: 1,
      whileAsleep: 1,
      afterTown: 0,
    });
  });

  it("a sleep on one engine leaves the other engine entities awake", async () => {
    const a = await boot();
    const b = await boot();
    const told = listen(a);
    const ids: Record<string, EntityId[]> = { a: [], b: [] };
    const town = (key: "a" | "b", engine: GwenEngine) => {
      const Thing = defineActor(`KeepDormantThingE${key}`, Prefab, () => {});
      const Town = defineScene(
        "Town",
        () => {
          const thing = useActor(Thing);
          onEnter((_params, info) => {
            if (info?.fresh === true) ids[key]?.push(thing.spawn());
          });
        },
        { keepAlive: true },
      );
      const Bare = defineScene("Bare", () => {}, { keepAlive: true });
      return engine
        .use(Thing._plugin)
        .then(() => startScenes(engine, manifestOf(Town, Bare, ...plainScenes("House")), "Town"));
    };
    await town("a", a);
    await town("b", b);
    const navigator = navigatorOf(a);

    await navigator.push("Bare");
    const afterTown = { a: flags(a, ids.a ?? []), b: flags(b, ids.b ?? []) };
    await navigator.push("House");

    expect({
      afterTown,
      slept: told.slept.map((t) => [t.scene, t.ids.length]),
    }).toEqual({
      afterTown: { a: [true], b: [false] },
      slept: [
        ["Town", 1],
        ["Bare", 0],
      ],
    });
  });
});
