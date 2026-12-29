/**
 * @file The bounds of an orthographic camera hold what it shows. Real engine, `ScreenPlugin` with a
 * container that can be resized, the state that the renderer reads.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { RenderHostPlugin, ScreenPlugin } from "@gwenjs/renderer-core";
import type { ScreenSizeProvider, ViewportRegion } from "@gwenjs/schema";
import type { EntityId, GwenEngine } from "#gwen/core";
import { defineActor, definePrefab } from "#gwen/actor";
import {
  Camera,
  CameraBounds,
  CameraCorePlugin,
  OrthographicCameraPrefab,
  setCameraFollow,
  useCamera,
  type BoundsOpts2D,
  type Camera2DHandle,
} from "../src/index.js";
import { makeTargets } from "./helpers/follow-target.js";
import { addCamera, pictures } from "./helpers/place.js";

const opened: RealEngineHandle[] = [];
let names = 0;

afterEach(async () => {
  vi.restoreAllMocks();
  for (const handle of opened.splice(0)) await handle.dispose();
});

const FULL = { x: 0, y: 0, width: 1, height: 1 };
const BOX = { minX: 0, maxX: 1000, minY: 0, maxY: 600 };
/** The six numbers of `CameraBounds`, as a game writes them by hand. */
const SIX = { ...BOX, minZ: -Infinity, maxZ: Infinity };

/** A container whose size the test changes. */
function container(width: number, height: number) {
  let report: ((width: number, height: number) => void) | undefined;
  const provider: ScreenSizeProvider = {
    getSize: () => ({ width, height }),
    subscribe(callback) {
      report = callback;
      return () => {
        report = undefined;
      };
    },
  };
  return {
    provider,
    resize(nextWidth: number, nextHeight: number): void {
      width = nextWidth;
      height = nextHeight;
      report?.(width, height);
    },
  };
}

interface Setup {
  size?: [number, number];
  viewports?: Record<string, ViewportRegion>;
  screen?: boolean;
  /** Bounds and `noPlace: 1` given by the prefab. */
  prefab?: typeof SIX;
}

/** A started engine with a 400x300 view, one orthographic camera actor and its targets. */
async function open(setup: Setup = {}) {
  const { size = [400, 300], viewports = { main: FULL }, screen = true, prefab } = setup;
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    scenes: true,
    physicsHz: 60,
  });
  opened.push(handle);
  const { engine } = handle;
  const box = container(...size);
  await engine.use(RenderHostPlugin({ viewports }));
  if (screen) await engine.use(ScreenPlugin({ sizeProvider: box.provider }));
  await engine.use(CameraCorePlugin());
  const targets = await makeTargets(engine);
  let last: Camera2DHandle | undefined;
  const parts =
    prefab === undefined
      ? definePrefab([OrthographicCameraPrefab])
      : definePrefab([
          OrthographicCameraPrefab,
          { def: CameraBounds, defaults: prefab },
          { def: Camera, defaults: { noPlace: 1 } },
        ]);
  const actor = defineActor(`ViewCamera${names++}`, parts, (viewport: string | undefined) => {
    last = useCamera({ projection: "orthographic", viewport: viewport ?? "main" });
  });
  await engine.use(actor._plugin);
  await engine.startExternal();
  return {
    engine,
    box,
    targets,
    spawn(viewport = "main"): { id: EntityId; camera: Camera2DHandle } {
      const id = actor._plugin.spawn(viewport);
      if (last === undefined) throw new Error("the camera actor made no camera");
      return { id, camera: last };
    },
  };
}

type View = Awaited<ReturnType<typeof open>>;

async function show(engine: GwenEngine, count = 3): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) await engine.advance(1 / 60);
}

function placeOf(engine: GwenEngine, viewport = "main"): number[] {
  const position = engine.inject("cameraManager").get(viewport)?.worldTransform.position;
  return position === undefined ? [] : [position.x, position.y];
}

function depthOf(engine: GwenEngine, viewport: string): number | undefined {
  return engine.inject("cameraManager").get(viewport)?.worldTransform.position.z;
}

/** A camera that takes the place of its target in one step, and the call that moves the target. */
async function chase(view: View, x: number, y: number) {
  const { engine, targets } = view;
  const { id, camera } = view.spawn();
  const hero = targets.spawn(x, y);
  await show(engine, 1);
  setCameraFollow(engine, id, hero, { lerp: 1 });
  return {
    id,
    camera,
    async at(nextX: number, nextY = y): Promise<number[]> {
      targets.move(hero, nextX, nextY);
      await show(engine);
      return placeOf(engine);
    },
  };
}

const NO_SIZE = "CAMERA:BOUNDS_NO_VIEW_SIZE";

/** The payloads of the warnings of `engine` about a view with no size. */
function noSizeWarnings(engine: GwenEngine): () => unknown[] {
  const warn = vi.spyOn(engine.logger, "warn");
  return () =>
    warn.mock.calls
      .map((call) => call[1])
      .filter((data) => Object.values(data ?? {}).includes(NO_SIZE));
}

const onceInDev: unknown[] = __GWEN_DEV__ ? [expect.objectContaining({ code: NO_SIZE })] : [];

describe("the bounds of an orthographic camera", () => {
  it("the view stops at the four edges", async () => {
    const view = await open();
    const { engine, targets } = view;
    const { id, camera } = view.spawn();
    camera.setPosition(500, 300);
    camera.setBounds(BOX);
    const hero = targets.spawn(1000, 600);
    await show(engine, 1);
    setCameraFollow(engine, id, hero, { lerp: 0.5 });
    const screen = engine.inject("screenService");
    const outside: unknown[] = [];
    const glide = async (x: number, y: number): Promise<number[]> => {
      targets.move(hero, x, y);
      for (let frame = 0; frame < 40; frame += 1) {
        await engine.advance(1 / 60);
        const shown = screen.computeBoundsFor("main", 400, 300);
        if (!shown) throw new Error("no view");
        const { minX, maxX, minY, maxY } = shown;
        if (minX < 0 || maxX > 1000 || minY < 0 || maxY > 600) outside.push(shown);
      }
      return placeOf(engine);
    };

    expect(await glide(1000, 600)).toEqual([800, 450]);
    expect(await glide(0, 0)).toEqual([200, 150]);
    expect(await glide(1000, 0)).toEqual([800, 150]);
    expect(await glide(0, 600)).toEqual([200, 450]);
    expect(outside).toEqual([]);
  });

  it("a new zoom or size moves the limit", async () => {
    const view = await open();
    const { engine, box } = view;
    const follower = await chase(view, 1000, 150);
    follower.camera.setBounds(BOX);
    const seen: number[][] = [];
    const next = async (): Promise<void> => {
      await show(engine);
      seen.push(placeOf(engine));
    };

    await next();
    follower.camera.setZoom(2);
    await next();
    follower.camera.setZoom(1);
    await next();
    box.resize(200, 300);
    await next();
    box.resize(400, 300);
    await next();
    engine.inject("viewportManager").set("main", { x: 0, y: 0, width: 0.5, height: 1 });
    await next();

    expect(seen.map(([x]) => x)).toEqual([800, 900, 800, 900, 800, 900]);
  });

  it("a view not smaller than its bounds stays at the middle", async () => {
    const view = await open();
    const { engine } = view;
    const follower = await chase(view, 1000, 150);
    follower.camera.setBounds({ ...BOX, maxX: 300 });
    const each = new Set<number | undefined>();
    engine.hooks.hook("engine:afterTick", () => void each.add(placeOf(engine)[0]));
    for (const x of [1000, -1000, 137]) await follower.at(x);
    expect([...each]).toEqual([150]);

    // As large as the view: the middle. One unit larger: limited.
    follower.camera.setBounds({ ...BOX, maxX: 400 });
    expect([await follower.at(1000), await follower.at(-1000)]).toEqual([
      [200, 150],
      [200, 150],
    ]);
    follower.camera.setBounds({ ...BOX, maxX: 401 });
    expect([await follower.at(1000), await follower.at(-1000)]).toEqual([
      [201, 150],
      [200, 150],
    ]);
  });

  it("a box with no height keeps y and follows x", async () => {
    const follower = await chase(await open(), 500, 700);
    follower.camera.setBounds({ minX: 0, maxX: 1000, minY: 100, maxY: 100 });

    expect(await follower.at(500, 700)).toEqual([500, 100]);
    expect(await follower.at(1000, -50)).toEqual([800, 100]);
    expect(await follower.at(0, 0)).toEqual([200, 100]);
  });

  it("infinite sides and a bad zoom never give NaN", async () => {
    const follower = await chase(await open(), 0, 150);
    const both = async (bounds: BoundsOpts2D): Promise<number[][]> => {
      follower.camera.setBounds(bounds);
      return [await follower.at(-5000), await follower.at(5000)];
    };

    expect(await both({ minX: 0 })).toEqual([
      [200, 150],
      [5000, 150],
    ]);
    expect(await both({ maxX: 1000 })).toEqual([
      [-5000, 150],
      [800, 150],
    ]);
    expect(await both({})).toEqual([
      [-5000, 150],
      [5000, 150],
    ]);
    for (const zoom of [0, -1, Number.NaN, Infinity]) {
      follower.camera.setZoom(zoom);
      expect(await both(BOX), `zoom ${zoom}`).toEqual([
        [0, 150],
        [1000, 150],
      ]);
    }
  });

  it("holds center and the default holds view", async () => {
    const view = await open({ viewports: { main: FULL, hand: FULL } });
    const { engine } = view;
    const follower = await chase(view, 1000, 150);

    follower.camera.setBounds({ ...BOX, holds: "center" });
    expect(await follower.at(1000)).toEqual([1000, 150]);
    follower.camera.setBounds(BOX);
    expect(await follower.at(1000)).toEqual([800, 150]);

    // Six numbers written by hand on a camera that has no bounds yet.
    const bare = addCamera(engine, { x: 2000, y: 150, noPlace: 0 }, "hand");
    engine.addComponent(bare, CameraBounds, SIX);
    await show(engine);
    expect(placeOf(engine, "hand")).toEqual([800, 150]);

    const made = await chase(await open({ prefab: SIX }), 1000, 150);
    expect(await made.at(1000)).toEqual([800, 150]);
  });

  it("a perspective camera is unchanged beside a held view", async () => {
    const view = await open({ viewports: { main: FULL, deep: FULL } });
    const { engine } = view;
    const bounds = { ...BOX, minZ: 5, maxZ: 20 };
    // A zoom of 1 on both: only the projection tells them apart.
    for (const [viewport, projectionType] of [
      ["main", 0],
      ["deep", 1],
    ] as const) {
      const id = addCamera(engine, { projectionType, x: 2000, y: 10, noPlace: 0 }, viewport);
      engine.addComponent(id, CameraBounds, bounds);
    }
    await show(engine);

    expect([...placeOf(engine, "deep"), depthOf(engine, "deep")]).toEqual([1000, 10, 5]);
    expect([...placeOf(engine, "main"), depthOf(engine, "main")]).toEqual([800, 150, 5]);
  });

  it("each viewport uses its own size", async () => {
    const view = await open({
      size: [800, 300],
      viewports: {
        left: { x: 0, y: 0, width: 0.5, height: 1 },
        right: { x: 0.5, y: 0, width: 0.25, height: 1 },
      },
    });
    for (const viewport of ["left", "right"]) {
      const { camera } = view.spawn(viewport);
      camera.setPosition(1000, 150);
      camera.setBounds(BOX);
    }
    await show(view.engine);

    expect([placeOf(view.engine, "left"), placeOf(view.engine, "right")]).toEqual([
      [800, 150],
      [900, 150],
    ]);
  });

  it("a first place holds the view", async () => {
    const view = await open({ prefab: SIX });
    const { engine, targets } = view;
    const hero = targets.spawn(1000, 150);
    await show(engine, 1);
    const seen = pictures(engine);
    const { id } = view.spawn();
    setCameraFollow(engine, id, hero, { lerp: 0.1 });

    await engine.advance(1 / 1000);
    expect(engine.frame.steps).toBe(0);
    await show(engine, 2);

    expect(seen).toEqual(["800,150", "800,150", "800,150"]);
  });

  it("no view size limits the centre and warns once", async () => {
    const first = await open({ viewports: { main: FULL } });
    const warned = noSizeWarnings(first.engine);
    const follower = await chase(first, 5000, 150);
    follower.camera.setBounds(BOX);
    expect(await follower.at(5000)).toEqual([800, 150]);
    expect(warned()).toEqual([]);
    await first.engine.unuse("gwen:screen");
    expect(await follower.at(5000)).toEqual([1000, 150]);
    expect(await follower.at(-5000)).toEqual([0, 150]);
    expect(warned()).toEqual(onceInDev);

    // A second engine says it once too: no size, then a viewport that is not registered.
    const unsized: Setup[] = [{ size: [0, 0] }, { screen: false }, {}];
    for (const setup of unsized) {
      const view = await open(setup);
      const own = noSizeWarnings(view.engine);
      for (const viewport of ["ghost", "lost"]) {
        const { camera } = view.spawn(viewport);
        camera.setPosition(5000, 150);
        camera.setBounds(BOX);
      }
      await show(view.engine);
      expect(placeOf(view.engine, "ghost")).toEqual([1000, 150]);
      expect(own()).toEqual(onceInDev);
    }

    // Nothing asks for the view: every side infinite, only z finite, or the centre held.
    const quiet = await open({ screen: false });
    const silent = noSizeWarnings(quiet.engine);
    const { id, camera } = quiet.spawn();
    camera.setPosition(5000, 150);
    await show(quiet.engine);
    const open4 = { minX: -Infinity, maxX: Infinity, minY: -Infinity, maxY: Infinity };
    quiet.engine.addComponent(id, CameraBounds, { ...open4, minZ: 0, maxZ: 10 });
    await show(quiet.engine);
    camera.setBounds({ ...BOX, holds: "center" });
    await show(quiet.engine);
    expect(placeOf(quiet.engine)).toEqual([1000, 150]);
    expect(silent()).toEqual([]);
  });
});
