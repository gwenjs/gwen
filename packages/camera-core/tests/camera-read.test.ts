/**
 * @file A read asks for the cameras that no pass gave yet. Real engine, `CameraSystem`, render
 * host. A camera that is not turned answers the ray under the centre of the view from its own x.
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  createRealEngine,
  setEntityDormant,
  startScenes,
  type RealEngineHandle,
} from "@gwenjs/core/testing";
import {
  type CameraState,
  RenderHostPlugin,
  ScreenPlugin,
  screenToRay,
  StaticSizeProvider,
  UnavailableCameraError,
} from "@gwenjs/renderer-core";
import type { EntityId, GwenEngine } from "#gwen/core";
import { defineActor, definePrefab, useActor, useTransform } from "#gwen/actor";
import { defineScene, onEnter, useSystem } from "#gwen/scene";
import { defineSystem, onUpdate, useQuery } from "#gwen/system";
import {
  addCameraAdjuster,
  Camera,
  CameraBounds,
  CameraSystem,
  OrthographicCameraPrefab,
  setCameraClock,
  setCameraFollow,
  useCamera,
} from "../src/index.js";
import { addCamera, closeGames, openGame, show } from "./helpers/place.js";

const opened: RealEngineHandle[] = [];
let names = 0;

afterEach(async () => {
  await closeGames();
  for (const handle of opened.splice(0)) await handle.dispose();
});

/** Too short for a step: the next `advance` draws a picture only. */
const SHORT = 1 / 1000;

/** The x of the camera that answers the centre of the view, or `none`. */
function ray(viewport = "main"): number | "none" {
  try {
    return Math.round(screenToRay(400, 300, viewport).origin.x * 100) / 100;
  } catch (error: unknown) {
    if (error instanceof UnavailableCameraError) return "none";
    throw error;
  }
}

const readIn = (engine: GwenEngine): number | "none" => engine.run(() => ray());

/** What the store holds, or answers, on `main`. */
const stored = (engine: GwenEngine): number | undefined =>
  engine.inject("cameraManager").get("main")?.worldTransform.position.x;

/** A real engine with the render host and an 800x600 screen. `early` comes before them. */
async function open(early?: (engine: GwenEngine) => void): Promise<GwenEngine> {
  const options = { variant: "light", maxEntities: 16, physicsHz: 60, scenes: true } as const;
  const handle = await createRealEngine(options);
  opened.push(handle);
  early?.(handle.engine);
  await handle.engine.use(RenderHostPlugin());
  const size = { width: 800, height: 600 };
  await handle.engine.use(ScreenPlugin({ sizeProvider: StaticSizeProvider(size) }));
  return handle.engine;
}

/** `run` in the `onUpdate` of a system, at each step. */
async function inUpdate(engine: GwenEngine, run: () => void): Promise<void> {
  const Probe = defineSystem(`ReadProbe${names++}`, () => {
    onUpdate(run);
  });
  await engine.use(Probe());
}

/** Registers an actor at `x`; the returned call spawns one. */
async function target(engine: GwenEngine, x: () => number): Promise<() => EntityId> {
  const Target = defineActor(`ReadTarget${names++}`, definePrefab([]), () => {
    const transform = useTransform();
    transform.setPosition(x(), 0);
    onUpdate(() => transform.setPosition(x(), 0));
    return {};
  });
  await engine.use(Target._plugin);
  return () => engine.run(() => useActor(Target).spawn());
}

const LEAVE = ["destroyed", "asleep", "inactive"] as const;
const LIMITS = { minX: -1000, maxX: 650, minY: -1000, maxY: 1000, minZ: -1000, maxZ: 1000 };

describe("a read of the camera", () => {
  it("a step with no time", async () => {
    const seen: Record<string, unknown[]> = {};
    for (const way of ["timeScale", "held", "real"]) {
      // A variable step: it runs with no time, where a fixed one would not run at all.
      const engine = await openGame(0);
      const spawn = await target(engine, () => 700);
      await engine.startExternal();
      const hero = spawn();
      // Another camera follows it: its pose can be read between two frames.
      setCameraFollow(engine, addCamera(engine, {}, "minimap"), hero, { lerp: 1 });
      await show(engine, 1);
      if (way === "held") engine.time.holdSimulation("game");
      else engine.time.timeScale = 0;
      const id = addCamera(engine, { x: 20, noPlace: 0 });
      setCameraFollow(engine, id, hero, { lerp: 1 });
      if (way === "real") setCameraClock(engine, id, "real");
      const reads: unknown[] = [readIn(engine)];
      await inUpdate(engine, () => reads.push(ray()));
      await show(engine, 1);
      seen[way] = [...reads, stored(engine)];
    }
    expect(seen).toEqual({ timeScale: [20, 20, 20], held: [20, 20, 20], real: [700, 700, 700] });
  });

  it("gone cameras", async () => {
    for (const way of LEAVE) {
      for (const alone of [false, true]) {
        const engine = await openGame();
        await engine.startExternal();
        const top = addCamera(engine, { priority: 10, x: 100, noPlace: 0 });
        if (!alone) addCamera(engine, { priority: 5, x: 200, noPlace: 0 });
        const leave = () => {
          if (way === "destroyed") engine.destroyEntity(top);
          if (way === "asleep") setEntityDormant(engine, top, true);
          if (way === "inactive") engine.addComponent(top, Camera, { active: 0 });
        };
        await show(engine, 1);
        leave();
        const between = readIn(engine);
        const expected = alone ? "none" : 200;
        expect(between, `${way}, between frames`).toBe(expected);
        await show(engine, 1, SHORT);
        // A read gives nothing to a picture: with no newcomer it stays as it was.
        expect(stored(engine), way).toBe(100);

        const inStep: unknown[] = [];
        await inUpdate(engine, () => {
          const all = engine.inject("cameraManager").getAll().get("main");
          inStep.push([ray(), stored(engine), all?.worldTransform.position.x]);
        });
        await show(engine, 1);
        const x = alone ? undefined : 200;
        expect(inStep, `${way}, in a step`).toEqual([[expected, x, x]]);
      }
    }
  });

  it("a waiting camera", async () => {
    const answers: Record<string, unknown[]> = {};
    for (const way of ["destroyed", "inactive", "re-prioritised", "moved"]) {
      const engine = await openGame();
      const spawn = await target(engine, () => 700);
      addCamera(engine, { x: 100, noPlace: 0 });
      await engine.startExternal();
      await show(engine, 1);
      const seen: unknown[] = [];
      await inUpdate(engine, () => {
        if (seen.length > 0) return;
        // Made in this step, its target has no pose yet: it answers from its own place.
        const id = addCamera(engine, { priority: 5, x: 55 });
        setCameraFollow(engine, id, spawn(), { lerp: 0.1 });
        const store = engine.inject("cameraManager");
        seen.push(store.getAll().get("main")?.worldTransform.position.x, ray());
        if (way === "destroyed") engine.destroyEntity(id);
        if (way === "inactive") engine.addComponent(id, Camera, { active: 0 });
        if (way === "re-prioritised") engine.addComponent(id, Camera, { priority: -5 });
        if (way === "moved") engine.addComponent(id, Camera, { x: 66 });
        seen.push(ray());
      });
      await show(engine, 1);
      answers[way] = seen;
    }
    expect(answers).toEqual({
      destroyed: [55, 55, 100],
      inactive: [55, 55, 100],
      "re-prioritised": [55, 55, 100],
      moved: [55, 55, 66],
    });
  });

  it("writes nothing", async () => {
    const run = async (reads: number) => {
      const engine = await openGame();
      let at = 0;
      const spawn = await target(engine, () => (at += 30));
      await engine.startExternal();
      const id = addCamera(engine);
      at = -30;
      setCameraFollow(engine, id, spawn(), { lerp: 0.1 });
      addCameraAdjuster(engine, "turn", (camera) => {
        camera.rotX += 0.2;
        camera.rotY += 0.3;
        camera.rotZ += 0.1;
      });
      const turn = () => engine.inject("cameraManager").get("main")?.worldTransform.rotation;
      const first: unknown[] = [];
      await inUpdate(engine, () => {
        if (first.length > 0) return;
        const asked = Array.from({ length: reads }, () => [ray(), turn()]);
        const { x, y, z, noPlace, rotX, rotY, rotZ } = engine.getComponent(id, Camera) ?? {};
        first.push(asked, { x, y, z, noPlace, rotX, rotY, rotZ });
      });
      const drawn: [number, unknown][] = [];
      engine.hooks.hook("engine:render", () => {
        drawn.push([Math.round((stored(engine) ?? Number.NaN) * 100) / 100, turn()]);
      });
      for (let step = 0; step < 5; step += 1) await engine.advance(1 / 60);
      return { first, drawn };
    };
    const read = await run(2);
    const none = await run(0);
    // The rotation as `Camera` keeps it: 32-bit floats. A read gives what its step draws.
    const one = { x: Math.fround(0.2), y: Math.fround(0.3), z: Math.fround(0.1) };
    expect(read.drawn).toEqual(none.drawn);
    expect(read.drawn[0]).toEqual([0, one]);
    const untouched = { x: 0, y: 0, z: 0, noPlace: 1, rotX: 0, rotY: 0, rotZ: 0 };
    const answer = [0, one];
    expect(read.first).toEqual([[answer, answer], untouched]);
    expect(read.drawn.map(([x]) => x)).toEqual([0, 3, 8.7, 16.83, 27.15]);

    // A placed camera outside its bounds, and one that follows with no delay: read, not written.
    const Place = await openGame();
    const hero = await target(Place, () => 700);
    await Place.startExternal();
    const spawned = hero();
    await show(Place, 1);
    const bounded = addCamera(Place, { x: 900, noPlace: 0 });
    Place.addComponent(bounded, CameraBounds, { ...LIMITS, holds: 1 });
    expect(readIn(Place)).toBe(650);
    expect(Place.getComponent(bounded, Camera)?.x).toBe(900);
    Place.destroyEntity(bounded);
    const following = addCamera(Place, { x: 20, noPlace: 0 });
    setCameraFollow(Place, following, spawned, { lerp: 1 });
    expect(readIn(Place)).toBe(700);
    expect(Place.getComponent(following, Camera)?.x).toBe(20);
    // One that follows with a delay, and one whose target is gone, answer from their place.
    Place.destroyEntity(following);
    const slow = addCamera(Place, { x: 30, noPlace: 0 });
    setCameraFollow(Place, slow, spawned, { lerp: 0.5 });
    expect(readIn(Place)).toBe(30);
    Place.destroyEntity(slow);
    const lost = addCamera(Place, { x: 40, noPlace: 0 });
    setCameraFollow(Place, lost, spawned, { lerp: 1 });
    Place.destroyEntity(spawned);
    expect(readIn(Place)).toBe(40);
  });

  it("same picture", async () => {
    const run = async (reads: boolean) => {
      const engine = await openGame();
      const spawn = await target(engine, () => 700);
      await engine.startExternal();
      const hero = spawn();
      const top = addCamera(engine, { priority: 1, x: 100, noPlace: 0 });
      await show(engine, 1);
      const seen: unknown[] = [];
      const read = () => {
        if (reads) seen.push(readIn(engine));
      };
      const picture = async () => {
        await show(engine, 1, SHORT);
        seen.push(`picture ${stored(engine)}`);
      };
      const step = async () => {
        await show(engine, 1);
        seen.push(`step ${stored(engine)}`);
      };
      // A camera with a place that follows with no delay: a picture keeps its place.
      const newcomer = addCamera(engine, { priority: 5, x: 50, noPlace: 0 });
      setCameraFollow(engine, newcomer, hero, { lerp: 1 });
      read();
      await picture();
      await step();
      engine.destroyEntity(newcomer);
      read();
      await picture();
      await step();
      engine.destroyEntity(top);
      read();
      await picture();
      return seen;
    };
    const drawn = ["picture 50", "step 700", "picture 700", "step 100", "picture 100"];
    expect(await run(false)).toEqual(drawn);
    const [a, b, c, d, e] = drawn;
    expect(await run(true)).toEqual([700, a, b, 100, c, d, "none", e]);

    const engine = await openGame();
    await engine.startExternal();
    addCamera(engine, { priority: 5, x: 200, noPlace: 0 });
    await show(engine, 1);
    // During a render a read asks nothing: the picture gave the cameras.
    const seen: unknown[] = [];
    const onMinimap = () => engine.run(() => ray("minimap"));
    const remove = engine.hooks.hook("engine:render", () => {
      addCamera(engine, { x: 100, noPlace: 0 }, "minimap");
      seen.push(onMinimap());
    });
    await show(engine, 1, SHORT);
    remove();
    // The camera of another provider stays through a read that asks.
    engine.inject("cameraManager").set("minimap", {
      worldTransform: { position: { x: 42, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
      projection: { type: "orthographic", zoom: 1, near: 0.1, far: 1000 },
      viewportId: "minimap",
      active: true,
      priority: 9,
    });
    addCamera(engine, { priority: 10, x: 300, noPlace: 0 });
    seen.push(readIn(engine), onMinimap());
    expect(seen).toEqual(["none", 300, 42]);
  });

  it("in an adjuster", async () => {
    const engine = await openGame();
    await engine.startExternal();
    addCamera(engine, { x: 100, noPlace: 0 });
    const inside: unknown[] = [];
    addCameraAdjuster(engine, "reader", () => {
      inside.push(readIn(engine));
    });
    const outside: unknown[] = [];
    await inUpdate(engine, () => outside.push(ray()));
    await show(engine, 1);
    // The pass a read asked for, then the pass of the step.
    expect([outside, inside]).toEqual([[100], ["none", "none"]]);
    await show(engine, 1);
    expect(inside).toEqual(["none", "none", "none"]);
  });

  it("in a query loop", async () => {
    const engine = await openGame();
    await engine.startExternal();
    const ids = [addCamera(engine, { x: 100, noPlace: 0 }), addCamera(engine, {}, "minimap")];
    const seen: unknown[] = [];
    const visited: EntityId[] = [];
    const Loop = defineSystem("ReadLoop", () => {
      const query = useQuery([Camera]);
      onUpdate(() => {
        for (const chunk of query) {
          for (let row = 0; row < chunk.count; row += 1) {
            visited.push(chunk.entityId(row));
            seen.push(ray());
          }
        }
      });
    });
    await engine.use(Loop());
    await show(engine, 1);
    expect(seen).toEqual([100, 100]);
    expect(visited).toEqual(ids);
  });

  it("a pass that throws", async () => {
    const engine = await open();
    // The screen service fails once when asked.
    let fails = 0;
    const screen = engine.inject("screenService");
    const info = screen.getOrCreateInfo.bind(screen);
    screen.getOrCreateInfo = (viewportId) => {
      if (fails === 0) return info(viewportId);
      fails -= 1;
      throw new Error("no size yet");
    };
    await engine.use(CameraSystem());
    await engine.startExternal();
    const id = addCamera(engine, { x: 900, noPlace: 0 });
    engine.addComponent(id, CameraBounds, { ...LIMITS, holds: 0 });

    fails = 1;
    expect(() => readIn(engine)).toThrow("no size yet");
    expect(readIn(engine)).toBe(250);
    // The pass of a step throws too.
    fails = 1;
    await engine.advance(1 / 60);
    expect(fails).toBe(0);
    addCamera(engine, { priority: 5, x: 10, noPlace: 0 });
    expect(readIn(engine)).toBe(10);
  });

  it("tick hook orders", async () => {
    const run = async (order: "before" | "after") => {
      const seen: unknown[] = [];
      const hook = (engine: GwenEngine) =>
        engine.hooks.hook("engine:tick", () => {
          if (engine.tryInject("cameraManager") === undefined) return;
          seen.push([stored(engine), readIn(engine)]);
        });
      const engine = await open(order === "before" ? hook : undefined);
      if (order === "after") hook(engine);
      await engine.use(CameraSystem());
      const Eye = defineActor(
        `ReadEye${names++}`,
        OrthographicCameraPrefab,
        () => void useCamera({ projection: "orthographic", viewport: "main" }),
      );
      await engine.use(Eye._plugin);
      const at = (name: string, x: number) =>
        defineScene(name, () => {
          const eye = useActor(Eye);
          onEnter(() => {
            engine.addComponent(eye.spawn(), Camera, { x, noPlace: 0 });
          });
        });
      const scenes = [at("A", 100), at("B", 300)];
      await startScenes(engine, (registry) => scenes.forEach((s) => registry.register(s)), "A");
      await engine.startExternal();
      await engine.advance(1 / 60);
      await engine.inject("scenes").replace("B");
      await engine.advance(1 / 60);
      return seen;
    };
    expect(await run("after")).toEqual([
      [100, 100],
      [300, 300],
    ]);
    // Before the render host the store does not know that the step started.
    expect(await run("before")).toEqual([
      [undefined, 100],
      [100, 300],
    ]);
  });

  it("installed again", async () => {
    const engine = await open();
    await engine.use(CameraSystem());
    await engine.startExternal();
    const first = addCamera(engine, { x: 100, noPlace: 0 });
    await engine.advance(1 / 60);
    await engine.unuse(CameraSystem().name);
    const second = addCamera(engine, { priority: 5, x: 300, noPlace: 0 });
    // Removed: no read asks.
    expect(readIn(engine)).toBe(100);
    await engine.use(CameraSystem());
    expect(readIn(engine)).toBe(300);
    // What a removed system left in the store is no camera of another provider.
    const reinstall = async (): Promise<void> => {
      await engine.advance(1 / 60);
      await engine.unuse(CameraSystem().name);
      await engine.use(CameraSystem());
    };
    await reinstall();
    engine.destroyEntity(second);
    expect(readIn(engine)).toBe(100);
    await reinstall();
    engine.destroyEntity(first);
    expect(readIn(engine)).toBe("none");
    // A picture with no step fills another viewport: the camera that is gone still answers no more.
    const third = addCamera(engine, { x: 100, noPlace: 0 });
    addCamera(engine, { x: 200, noPlace: 0 }, "minimap");
    await reinstall();
    engine.destroyEntity(third);
    await engine.advance(SHORT);
    expect(readIn(engine)).toBe("none");
    const seen: (number | "none")[] = [];
    await inUpdate(engine, () => seen.push(ray()));
    await engine.advance(1 / 60);
    expect(seen).toEqual(["none"]);
  });

  it("a system in each scene", async () => {
    const engine = await open();
    // The setup of a system runs as its scene is built: the scene before it still lives.
    const at = (name: string, x: number, options: Parameters<typeof defineScene>[2] = {}) =>
      defineScene(
        name,
        () => {
          useSystem(CameraSystem());
          onEnter(() => void addCamera(engine, { x, priority: x / 100, noPlace: 0 }));
        },
        options,
      );
    const scenes = [at("A", 100), at("B", 300), at("Over", 500, { overlay: "modal" })];
    await startScenes(engine, (registry) => scenes.forEach((s) => registry.register(s)), "A");
    await engine.startExternal();
    await engine.advance(1 / 60);
    const seen: (number | "none")[] = [];
    await inUpdate(engine, () => seen.push(ray()));
    const nav = engine.inject("scenes");
    await nav.replace("B");
    await engine.advance(1 / 60);
    const top = addCamera(engine, { x: 900, priority: 9, noPlace: 0 });
    await engine.advance(1 / 60);
    await nav.push("Over");
    engine.destroyEntity(top); // before the first pass of the system of the overlay
    expect(readIn(engine)).toBe(500);
    await engine.advance(1 / 60);
    // Its pass done, it answers: what it drew is not the camera of another provider.
    const over = addCamera(engine, { x: 800, priority: 8, noPlace: 0 });
    await engine.advance(1 / 60);
    engine.destroyEntity(over);
    expect(readIn(engine)).toBe(500);
    await nav.back();
    addCamera(engine, { x: 700, priority: 7, noPlace: 0 });
    await engine.advance(1 / 60);
    expect(seen).toEqual([300, 900, 500, 800, 700]);
  });

  it("a map a game keeps", async () => {
    const engine = await openGame(60);
    const store = engine.inject("cameraManager");
    addCamera(engine, { x: 100, noPlace: 0 });
    let kept: ReadonlyMap<string, CameraState> | undefined;
    let turns = 0;
    await inUpdate(engine, () => {
      if (kept !== undefined) return;
      kept = store.getAll();
      for (const viewportId of kept.keys()) {
        store.get(viewportId); // a read in the loop asks again: the loop still ends
        if (++turns > 9) break;
      }
    });
    await engine.advance(1 / 60);
    expect(turns).toBe(1);
    addCamera(engine, { priority: 5, x: 300, noPlace: 0 });
    const x = (state: CameraState | undefined) => state?.worldTransform.position.x;
    expect(x(kept?.get("main"))).toBe(100); // between two frames: the store, as `getAll()` gives it
    await show(engine, 3);
    expect(x(kept?.get("main"))).toBe(300);
    expect([...(kept?.values() ?? [])].map(x)).toEqual([300]);
    expect([...(kept ?? [])].map(([id, state]) => [id, x(state)])).toEqual([["main", 300]]);
    expect([...(kept?.entries() ?? [])].map(([id]) => id)).toEqual(["main"]);
    expect([...(kept?.keys() ?? [])]).toEqual(["main"]);
    expect([kept?.has("main"), kept?.size]).toEqual([true, 1]);
    kept?.forEach((state, id, map) => expect([x(state), id, map]).toEqual([300, "main", kept]));
  });
});
