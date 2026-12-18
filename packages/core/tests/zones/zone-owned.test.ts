/** What a zone setup makes belongs to the zone: hand-made entities and zone-only actors die with it. */
import { afterEach, describe, expect, it } from "vitest";
import * as actor from "../../src/actor/index.js";
import { useEngine } from "../../src/engine/engine-local.js";
import type { EntityId } from "../../src/types/entity.js";
import * as w from "./zone-world.js";

afterEach(w.stopEngines);

const newActor = () => actor.defineActor(actor.definePrefab([]), () => {});

/** `name:alive` of each entity, in the order given. */
const lives = (engine: { isAlive(id: EntityId): boolean }, made: Record<string, EntityId>) =>
  Object.entries(made)
    .map(([name, id]) => `${name}:${engine.isAlive(id)}`)
    .join();

describe("zone owned entities", () => {
  it("entities made in setup are dead after unload", async () => {
    const Thing = newActor();
    const made: Record<string, EntityId> = {};
    const scene: { handle?: { spawn(): EntityId } } = {};
    const { engine, world, errors } = await w.launch(1, 0, {
      ready: (booted) => booted.use(Thing._plugin),
      before: () => void (scene.handle = actor.useActor(Thing)), // a handle of the scene, not the zone
      extra: () => {
        const live = useEngine("test");
        made["raw"] = live.createEntity();
        made["own"] = actor.useActor(Thing).spawn();
        made["scene"] = scene.handle?.spawn() ?? made["raw"];
        const gone = live.createEntity();
        live.destroyEntity(gone); // the setup cleans up after itself
        made["gone"] = gone;
      },
    });
    await w.frames(engine, 3);
    const loaded = lives(engine, made);
    const late = engine.createEntity(); // made after the setup returned: not the zone's
    await w.visit(engine, world, 5000, 3);
    expect([loaded, lives(engine, made), engine.isAlive(late), errors.length]).toEqual([
      "raw:true,own:true,scene:true,gone:false",
      "raw:false,own:false,scene:false,gone:false",
      true,
      0,
    ]);
  });
});

describe("zone owned actors", () => {
  it("a zone installs an actor plugin and spawns in the same synchronous call", async () => {
    const Thing = newActor();
    const Plain = newActor();
    const made: Record<string, EntityId> = {};
    const { engine, errors } = await w.launch(1, 0, {
      extra: () => void (made["thing"] = actor.useActor(Thing).spawn()),
    });
    // The zone relies on this: `engine.use` runs the plugin setup before it returns.
    const plain = engine.run(() => {
      void engine.use(Plain._plugin); // not awaited
      return actor.useActor(Plain).spawn(); // the same synchronous call
    });
    await w.frames(engine, 3);
    expect([
      engine.isAlive(plain),
      lives(engine, made),
      w.entities(engine),
      errors.map((event) => event.code),
    ]).toEqual([true, "thing:true", 2, []]);
  });

  it("an actor used only by a zone spawns in setup and is gone after unload", async () => {
    const Wolf = newActor();
    const installs = (engine: Awaited<ReturnType<typeof w.boot>>) => {
      const names: string[] = [];
      engine.hooks.hook("plugin:registered", (name) => void names.push(name));
      return () => names.filter((name) => name === Wolf._plugin.name).length;
    };
    const launchWolves = async () => {
      let count = () => -1;
      const found = await w.launch(1, 0, {
        ready: async (booted) => void (count = installs(booted)),
        extra: () => {
          const wolves = actor.useActor(Wolf);
          for (let i = 0; i < 3; i += 1) wolves.spawn();
        },
      });
      return { ...found, installs: () => count() };
    };
    const [north, south] = [await launchWolves(), await launchWolves()];
    await w.frames(north.engine, 3);
    await w.frames(south.engine, 3);
    const loaded = [w.entities(north.engine), w.entities(south.engine)];
    await w.visit(north.engine, north.world, 5000, 3); // unload
    await w.visit(north.engine, north.world, 50, 3); // load again
    const again = [w.entities(north.engine), north.installs()];
    await w.visit(north.engine, north.world, 5000, 3);
    expect([
      loaded,
      again,
      [north.installs(), south.installs()],
      [w.entities(north.engine), w.entities(south.engine)],
      [...north.errors, ...south.errors].map((event) => event.code),
    ]).toEqual([[3, 3], [3, 1], [1, 1], [0, 3], []]);
  });
});
