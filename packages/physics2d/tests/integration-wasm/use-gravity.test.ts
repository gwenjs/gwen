/**
 * `useGravity` of physics2d: real WASM, real scenes and actors, public entry, dev and production.
 * +Y is down. A world has 1 unit per metre and the gravity `(3, 10)` unless a test says otherwise.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { startScenes } from "@gwenjs/core/testing";
import { createEngine } from "@gwenjs/core/node";
import { entityIndex, type EntityId, type GwenLogEntry } from "@gwenjs/schema";
import { defineActor, definePrefab, useActor } from "#gwen/actor";
import type { GwenEngine } from "#gwen/core";
import { defineScene, onEnter, onPreload, useScenes, type SceneFactory } from "#gwen/scene";
import { onUpdate } from "#gwen/system";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

const DT = 1 / 60;
const CONFIG = { x: 3, y: 10 };
/** `f32::MAX`, the largest number the world takes. */
const F32_MAX = 3.4028234663852886e38;

const isolated: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of isolated.splice(0)) await engine.stop();
  await disposeWorlds();
});

/** Every test reads this first: without the composable it fails on this assertion. */
function composableExists(): void {
  expect(typeof physics2d.useGravity, "useGravity").toBe("function");
}

/** A scene that calls `useGravity` once, and the handle its last factory run got. */
function gravityScene(
  name: string,
  options?: physics2d.GravityOptions,
  sceneOptions?: Parameters<typeof defineScene>[2],
) {
  const got: { handle?: physics2d.UseGravityHandle } = {};
  const scene = defineScene(
    name,
    () => {
      got.handle = physics2d.useGravity(options);
    },
    sceneOptions,
  );
  const set = (next?: physics2d.GravityOptions): void => {
    if (got.handle === undefined) throw new Error(`no handle in "${name}"`);
    got.handle.set(next);
  };
  return { scene, set };
}

const Menu = () => defineScene("menu", () => {});

/** A world with these scenes, the first one entered. */
async function open(
  scenes: readonly SceneFactory[],
  config: physics2d.Physics2DConfig = {},
  logger?: Parameters<typeof openEngine>[1],
) {
  composableExists();
  const { handle, wasm, memory } = await openEngine(64, logger);
  const { engine } = handle;
  const plugin = () =>
    physics2d.Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity: CONFIG, ...config });
  await engine.use(plugin());
  const [first] = scenes;
  await startScenes(
    engine,
    (registry) => scenes.forEach((scene) => registry.register(scene)),
    first?.sceneName,
  );
  const physics = () => engine.inject("physics2d");
  const advance = (frames: number) => handle.advance(frames, DT);
  const nav = () => engine.run(() => useScenes());
  /** A box of half size 0.5. */
  const box = (x: number, y: number) => {
    const id = engine.createEntity();
    physics().addRigidBody(id, "dynamic", x, y);
    physics().addBoxCollider(id, 0.5, 0.5);
    return id;
  };
  const still = (id: EntityId, hw: number, hh: number, x: number, y: number, oneWay = false) => {
    physics().addRigidBody(id, "fixed", x, y);
    physics().addBoxCollider(id, hw, hh, { oneWay });
  };
  const yOf = (id: EntityId) => physics().getPosition(id)?.y ?? Number.NaN;
  const sleeping = (id: EntityId) => wasm.physics_is_body_sleeping(entityIndex(id));
  let probe: EntityId | undefined;
  /** The gravity one step gives a body at rest, far from everything. */
  const pull = async () => {
    probe ??= box(500, 0);
    physics().setLinearVelocity(probe, 0, 0);
    await advance(1);
    const speed = physics().getLinearVelocity(probe);
    return {
      x: Math.round((speed?.x ?? Number.NaN) * 60),
      y: Math.round((speed?.y ?? Number.NaN) * 60),
    };
  };
  const forget = () => {
    probe = undefined;
  };
  const world = { handle, engine, memory, plugin, physics, advance, nav };
  return { ...world, box, still, yOf, sleeping, pull, forget };
}

/** A world in an instance of its own, with its own linear memory, and one falling crate. */
async function alone() {
  const gravity = gravityScene("alone");
  const engine = await createEngine({ variant: "physics2d", maxEntities: 8, physicsHz: 60 });
  isolated.push(engine);
  await engine.use(
    physics2d.Physics2DPlugin({ maxEntities: 8, pixelsPerMeter: 1, gravity: CONFIG }),
  );
  await startScenes(engine, (registry) => registry.register(gravity.scene), "alone");
  await engine.startExternal();
  const physics = engine.inject("physics2d");
  const crate = engine.createEntity();
  physics.addRigidBody(crate, "dynamic", 0, 0);
  physics.addBoxCollider(crate, 0.5, 0.5);
  const advance = async (frames: number) => {
    for (let frame = 0; frame < frames; frame += 1) await engine.advance(DT);
  };
  const state = () => ({
    position: physics.getPosition(crate),
    velocity: physics.getLinearVelocity(crate),
  });
  const memory = () => {
    const live = engine.inject("wasm:bridge").getLinearMemory();
    if (!(live instanceof WebAssembly.Memory)) throw new Error("no memory");
    return new Uint8Array(live.buffer);
  };
  return { set: gravity.set, advance, state, memory };
}

describe("useGravity 2D", () => {
  it("new gravity from the next step", async () => {
    const warnings: string[] = [];
    const logger = {
      providers: [{ handle: (entry: GwenLogEntry) => void warnings.push(entry.message) }],
    };
    const suspect = () => warnings.filter((line) => line.includes("SUSPECT_GRAVITY")).length;
    const moon = gravityScene("moon", { y: 80 });
    const world = await open(
      [Menu(), moon.scene],
      { pixelsPerMeter: 50, gravity: { x: 150, y: 500 } },
      logger,
    );
    expect(await world.pull()).toEqual({ x: 150, y: 500 });

    await world.nav().replace("moon");
    expect(await world.pull(), "x is left out").toEqual({ x: 150, y: 80 });

    moon.set({ x: 60 });
    expect(await world.pull(), "set gives a whole value").toEqual({ x: 60, y: 500 });

    moon.set();
    expect(await world.pull(), "no option is the config").toEqual({ x: 150, y: 500 });
    // Weak enough for the warning of a config: a scene asking for it is not warned.
    moon.set({ x: 0, y: 1 });
    expect(await world.pull()).toEqual({ x: 0, y: 1 });
    expect(suspect()).toBe(0);
    // The same value in a config is: the logger of this test hears the warning.
    await open([Menu()], { pixelsPerMeter: 50, gravity: { x: 0, y: 1 } }, logger);
    expect(suspect()).toBe(__GWEN_DEV__ ? 1 : 0);
  });

  it("a sleeping crate wakes on a change only", async () => {
    const room = gravityScene("room", { x: 0, y: 10 });
    const world = await open([room.scene], { gravity: { x: 0, y: 10 } });
    world.still(world.engine.createEntity(), 10, 0.5, 0, 1);
    const crate = world.box(0, 0);
    await world.advance(240);
    expect(world.sleeping(crate), "it sleeps on the floor").toBe(true);

    room.set({ x: 0, y: 10 });
    expect(world.sleeping(crate), "the same value").toBe(true);
    await world.advance(1);
    expect(world.sleeping(crate), "the same value, one step later").toBe(true);

    room.set({ x: 0, y: -10 });
    await world.advance(30);
    expect(world.yOf(crate), "it left the floor").toBeLessThan(-0.5);
  });

  it("the gravity of before comes back", async () => {
    const moon = gravityScene("moon", { y: 80 });
    const kept = gravityScene("kept", { y: 20 }, { keepAlive: true });
    const broken = defineScene("broken", () => {
      physics2d.useGravity({ y: 50 });
      onEnter(() => {
        throw new Error("a later onEnter");
      });
    });
    const world = await open([Menu(), moon.scene, kept.scene, broken]);
    const config = { x: 3, y: 10 };

    await world.nav().replace("moon");
    expect(await world.pull()).toEqual({ x: 3, y: 80 });
    await world.nav().replace("menu");
    expect(await world.pull(), "after a leave").toEqual(config);

    await expect(world.nav().replace("broken")).rejects.toThrow("a later onEnter");
    expect(await world.pull(), "after a failed entry").toEqual(config);

    await world.nav().replace("kept");
    expect(await world.pull()).toEqual({ x: 3, y: 20 });
    await world.nav().push("menu");
    expect(await world.pull(), "the kept scene sleeps").toEqual(config);
    await world.nav().back();
    expect(await world.pull(), "it woke").toEqual({ x: 3, y: 20 });

    await expect(world.engine.stop()).resolves.toBeUndefined();
  });

  it("one-way holds upside down", async () => {
    const room = gravityScene("room");
    const world = await open([room.scene], { gravity: { x: 0, y: 10 } });
    world.still(world.engine.createEntity(), 10, 0.2, 0, 0, true);
    // Thrown up from under the platform: it passes, and the flip comes while it is half through.
    const passing = world.box(-5, 1.5);
    world.physics().setLinearVelocity(passing, 0, -8);
    for (let frame = 0; frame < 60 && world.yOf(passing) > 0.4; frame += 1) await world.advance(1);
    expect(world.yOf(passing), "inside the platform at the flip").toBeGreaterThan(0);
    expect(world.yOf(passing), "inside the platform at the flip").toBeLessThanOrEqual(0.4);

    room.set({ y: -10 });
    const held = world.box(0, 2);
    const through = world.box(5, -2);
    world.physics().setLinearVelocity(through, 0, 10);
    await world.advance(240);
    expect(world.yOf(held), "held on the under side").toBeCloseTo(0.7, 1);
    expect(world.yOf(through), "passed from above, then held under").toBeCloseTo(0.7, 1);
    expect(world.yOf(passing), "it went on through").toBeLessThan(-2);
  });

  it("a restored memory keeps its gravity", async () => {
    composableExists();
    const tried = await alone();
    const twin = await alone();
    await tried.advance(5);
    await twin.advance(5);
    const copy = tried.memory().slice();

    tried.set({ y: -10 });
    await tried.advance(1);
    tried.memory().set(copy);
    for (let step = 0; step < 30; step += 1) {
      await tried.advance(1);
      await twin.advance(1);
      expect(tried.state(), `step ${step}`).toEqual(twin.state());
    }

    // The value the handle got last is not the one of the restored world: it must reach it.
    const before = tried.state().velocity?.y ?? Number.NaN;
    tried.set({ y: -10 });
    await tried.advance(1);
    expect(tried.state().velocity?.y).toBeCloseTo(before - 10 * DT, 4);
  });

  it("not finite is refused", async () => {
    const refused: { axis: string; value: number; error: unknown }[] = [];
    const got: { handles: physics2d.UseGravityHandle[] } = { handles: [] };
    const bad = [Number.NaN, Infinity, -Infinity, 1e39, -1e39, 3.4028236e38];
    const scene = defineScene("bad", () => {
      for (const value of bad) {
        for (const axis of ["x", "y"] as const) {
          refused.push({
            axis,
            value,
            error: thrown(() => physics2d.useGravity({ [axis]: value })),
          });
        }
      }
      expect(thrown(() => physics2d.useGravity({ x: F32_MAX, y: -F32_MAX }))).toBeUndefined();
      got.handles = [physics2d.useGravity({ y: 20 }), physics2d.useGravity({ y: 30 })];
    });
    const world = await open([scene]);
    const refusal = (axis: string, value: number) =>
      expect.objectContaining({
        code: "PHYSICS2D:INVALID_GRAVITY",
        message: expect.stringMatching(
          new RegExp(`useGravity.*gravity\\.${axis}.*${String(value).replace("+", "\\+")}`),
        ),
      });
    expect(refused).toHaveLength(bad.length * 2);
    for (const { axis, value, error } of refused) expect(error).toEqual(refusal(axis, value));

    const [covered, top] = got.handles;
    for (const handle of [covered, top]) {
      for (const value of bad) {
        for (const axis of ["x", "y"] as const) {
          expect(thrown(() => handle?.set({ [axis]: value }))).toEqual(refusal(axis, value));
        }
      }
    }
    expect(await world.pull()).toEqual({ x: 3, y: 30 });
  });

  it("the last scene entered wins", async () => {
    const got: { first?: physics2d.UseGravityHandle; base?: physics2d.UseGravityHandle } = {};
    const base = defineScene("base", () => {
      got.first = physics2d.useGravity({ y: 15 });
      got.base = physics2d.useGravity({ y: 20 });
    });
    const over = gravityScene("over", { y: 30 }, { overlay: "passthrough" });
    const world = await open([base, Menu(), over.scene]);
    expect(await world.pull(), "two calls: the last one").toEqual({ x: 3, y: 20 });
    got.first?.set({ y: 16 });
    expect(await world.pull(), "the first call waits").toEqual({ x: 3, y: 20 });

    await world.nav().push("over");
    expect(await world.pull()).toEqual({ x: 3, y: 30 });
    got.base?.set({ y: 25 });
    expect(await world.pull(), "a covered scene waits").toEqual({ x: 3, y: 30 });
    over.set({ y: 31 });
    expect(await world.pull()).toEqual({ x: 3, y: 31 });
    await world.nav().close("over");
    expect(await world.pull(), "its own value is back").toEqual({ x: 3, y: 25 });

    const other = gravityScene("other", { y: 40 });
    const second = await open([other.scene]);
    expect(await second.pull()).toEqual({ x: 3, y: 40 });
    expect(await world.pull(), "two engines do not mix").toEqual({ x: 3, y: 25 });

    await world.nav().replace("menu");
    expect(await world.pull(), "no scene left: the config").toEqual({ x: 3, y: 10 });
  });

  it("set outside the entry moves nothing", async () => {
    let loading: () => void = () => {};
    let release: () => void = () => {};
    const inPreload = new Promise<void>((resolve) => (loading = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const got: { handle?: physics2d.UseGravityHandle } = {};
    const moon = defineScene(
      "moon",
      () => {
        got.handle = physics2d.useGravity({ y: 20 });
        onPreload(() => {
          loading();
          return gate;
        });
      },
      { keepAlive: true },
    );
    const world = await open([Menu(), moon]);
    const config = { x: 3, y: 10 };

    const moving = world.nav().replace("moon");
    await inPreload;
    expect(await world.pull(), "the factory ran, the scene is not in").toEqual(config);
    got.handle?.set({ y: 50 });
    expect(await world.pull(), "set before the entry").toEqual(config);
    release();
    await moving;
    expect(await world.pull(), "kept for the entry").toEqual({ x: 3, y: 50 });

    await world.nav().push("menu");
    got.handle?.set({ y: 60 });
    expect(await world.pull(), "set while asleep").toEqual(config);
    await world.nav().back();
    expect(await world.pull(), "kept for the wake").toEqual({ x: 3, y: 60 });

    // The plugin is still there: only the end of the scene stops this `set`.
    await world.nav().replace("menu");
    expect(await world.pull(), "after the leave").toEqual(config);
    expect(thrown(() => got.handle?.set({ y: 70 }))).toBeUndefined();
    expect(await world.pull(), "the scene is gone").toEqual(config);

    const lost = gravityScene("lost", { y: 40 });
    const other = await open([lost.scene]);
    expect(await other.pull()).toEqual({ x: 3, y: 40 });
    await other.engine.unuse("@gwenjs/physics2d");
    expect(thrown(() => lost.set({ y: 80 }))).toBeUndefined();
    await other.engine.use(other.plugin());
    other.forget();
    lost.set({ y: 90 });
    expect(await other.pull(), "the plugin of the call is gone").toEqual(config);
  });

  it("a hero takes the flipped up", async () => {
    const hero: { handle?: physics2d.UseCharacterControllerHandle; id?: EntityId } = {};
    const drive = { gravity: 900 };
    const Hero = defineActor(definePrefab([]), () => {
      const character = physics2d.useCharacterController();
      physics2d.useBoxCollider({ w: 16, h: 32 });
      hero.handle = character;
      const velocity = { x: 0, y: 0 };
      onUpdate((dt) => {
        velocity.y = character.grounded ? 0 : velocity.y + drive.gravity * dt;
        character.move(velocity, dt);
      });
    });
    const Slab = defineActor(definePrefab([]), () => {
      physics2d.useStaticBody();
      physics2d.useBoxCollider({ w: 1800, h: 40 });
      return {};
    });
    const got: { handle?: physics2d.UseGravityHandle } = {};
    const room = defineScene("room", () => {
      got.handle = physics2d.useGravity();
      const slabs = useActor(Slab);
      const heroes = useActor(Hero);
      onEnter(() => {
        // The floor has its top at y 16.3, the ceiling its bottom at y -116.3.
        slabs.spawn({ at: [0, 36.3] });
        slabs.spawn({ at: [0, -136.3] });
        heroes.spawn({ at: [0, 0] });
      });
    });
    const world = await open([room], { pixelsPerMeter: 50, gravity: { x: 0, y: 900 } });
    await world.advance(30);
    expect([hero.handle?.grounded, hero.handle?.groundNormal?.y]).toEqual([true, -1]);

    drive.gravity = -900;
    got.handle?.set({ y: -900 });
    await world.advance(90);
    expect([hero.handle?.grounded, hero.handle?.groundNormal?.y]).toEqual([true, 1]);
  });
});
