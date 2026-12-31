/**
 * @file `screenToRay` and `screenToWorld` take a point of the game, in CSS pixels, and agree with
 * the matrices of `writeCameraViews`, which the renderers draw with. Real engine, `CameraSystem`,
 * render host and screen plugin: the pixels below come from those matrices, not from the formula
 * under test.
 */
import { afterEach, describe, expect, it } from "vitest";
import * as camera from "@gwenjs/camera-core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { quatFromAxisAngle, type Quat, type Vec3 } from "@gwenjs/math";
import * as renderer from "@gwenjs/renderer-core";
import type { RenderView, ViewportRegion } from "@gwenjs/renderer-core";
import type { EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab, useActor, useTransform3D } from "#gwen/actor";
import { useHook, type GwenEngine } from "#gwen/core";
import { defineScene, onEnter, useSystem } from "#gwen/scene";
import { defineSystem, onUpdate, useComponent } from "#gwen/system";
import { runScenes } from "./fixtures/scene-driver/index";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "ray:probe": () => void;
  }
}

const DT = 1 / 60;
const FULL = { x: 0, y: 0, width: 1, height: 1 };

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

interface CameraSpec {
  readonly viewport?: string;
  readonly priority?: number;
  readonly position?: Vec3;
  readonly rotation?: Vec3;
  readonly zoom?: number;
}

interface Flat {
  setActive: (active: boolean) => void;
  setZoom: (zoom: number) => void;
  place: (at: Vec3) => void;
}

interface Game {
  readonly engine: GwenEngine;
  /** A camera on a viewport; `place` it, then `step`. */
  perspective(spec?: CameraSpec): { id: EntityId; place: (at: Vec3) => void };
  orthographic(spec?: CameraSpec): Flat;
  step(): Promise<void>;
}

async function openGame(
  viewports: Record<string, ViewportRegion> = { main: FULL },
  size = { width: 800, height: 600 },
): Promise<Game> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64, physicsHz: 60 });
  opened.push(handle);
  const { engine } = handle;
  await engine.use(renderer.RenderHostPlugin({ viewports }));
  await engine.use(renderer.ScreenPlugin({ sizeProvider: renderer.StaticSizeProvider(size) }));
  await engine.use(camera.CameraSystem());
  const made: { place: (at: Vec3) => void }[] = [];
  const flats: Flat[] = [];
  const Deep = defineActor("RayCamera3D", camera.PerspectiveCameraPrefab, (spec: CameraSpec) => {
    const lens = camera.useCamera({
      projection: "perspective",
      viewport: spec.viewport ?? "main",
      priority: spec.priority ?? 0,
    });
    const { position, rotation } = spec;
    if (position) lens.setPosition(position.x, position.y, position.z);
    if (rotation) lens.setRotation(rotation.x, rotation.y, rotation.z);
    made.push({ place: (at) => lens.setPosition(at.x, at.y, at.z) });
    return {};
  });
  const Flat = defineActor("RayCamera2D", camera.OrthographicCameraPrefab, (spec: CameraSpec) => {
    const lens = camera.useCamera({
      projection: "orthographic",
      viewport: spec.viewport ?? "main",
      priority: spec.priority ?? 0,
      zoom: spec.zoom ?? 1,
    });
    const data = useComponent(camera.Camera);
    const { position, rotation } = spec;
    if (position) data.$set({ x: position.x, y: position.y, z: position.z, noPlace: 0 });
    if (rotation) data.$set({ rotX: rotation.x, rotY: rotation.y, rotZ: rotation.z });
    flats.push({
      setActive: (active) => lens.setActive(active),
      setZoom: (zoom) => lens.setZoom(zoom),
      place: (at) => lens.setPosition(at.x, at.y, at.z),
    });
    return {};
  });
  await engine.use(Deep._plugin);
  await engine.use(Flat._plugin);
  await engine.startExternal();
  return {
    engine,
    perspective(spec = {}) {
      const entity = engine.run(() => useActor(Deep).spawn(spec));
      const last = made.at(-1);
      if (!last) throw new Error("no camera was made");
      return { id: entity, place: last.place };
    },
    orthographic(spec = {}) {
      engine.run(() => useActor(Flat).spawn(spec));
      const last = flats.at(-1);
      if (!last) throw new Error("no camera was made");
      return last;
    },
    step: () => engine.advance(DT),
  };
}

/** The view of one viewport, as a renderer reads it. */
function viewOf(engine: GwenEngine, viewportId = "main"): RenderView {
  const slots: RenderView[] = Array.from({ length: 4 }, () => ({
    viewportId: "",
    eye: "none",
    viewMatrix: new Float32Array(16),
    projectionMatrix: new Float32Array(16),
    pixelRect: { x: 0, y: 0, width: 0, height: 0 },
  }));
  const count = renderer.writeCameraViews(engine, slots);
  const found = slots.slice(0, count).find((slot) => slot.viewportId === viewportId);
  if (!found) throw new Error(`no view for ${viewportId}`);
  return found;
}

/** `m * v`, column-major. */
function apply(m: Float32Array, v: readonly number[]): number[] {
  return [0, 1, 2, 3].map((row) =>
    [0, 1, 2, 3].reduce((sum, col) => sum + (m[col * 4 + row] ?? 0) * (v[col] ?? 0), 0),
  );
}

/** The pixel of the game where a renderer draws `point` with `view` (density 1). */
function pixelOf(view: RenderView, point: Vec3): { x: number; y: number } {
  const clip = apply(view.projectionMatrix, apply(view.viewMatrix, [point.x, point.y, point.z, 1]));
  const [cx = 0, cy = 0, , w = 1] = clip;
  const rect = view.pixelRect;
  return {
    x: rect.x + ((cx / w + 1) / 2) * rect.width,
    y: rect.y + ((1 - cy / w) / 2) * rect.height,
  };
}

/** The place of the camera of `view`: the point its view matrix sends to the origin. */
function eyeOf(view: RenderView): Vec3 {
  const m = view.viewMatrix;
  const at = (column: number): number =>
    0 -
    ((m[column * 4] ?? 0) * (m[12] ?? 0) +
      (m[column * 4 + 1] ?? 0) * (m[13] ?? 0) +
      (m[column * 4 + 2] ?? 0) * (m[14] ?? 0));
  return { x: at(0), y: at(1), z: at(2) };
}

function along(origin: Vec3, direction: Vec3, distance: number): Vec3 {
  return {
    x: origin.x + direction.x * distance,
    y: origin.y + direction.y * distance,
    z: origin.z + direction.z * distance,
  };
}

function near(
  actual: { x: number; y: number; z?: number },
  expected: { x: number; y: number; z?: number },
  digits = 2,
): void {
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
  if (expected.z !== undefined) expect(actual.z).toBeCloseTo(expected.z, digits);
}

/** The corners of the rectangle of `view`, 0 and max, and one point inside. */
function cornersOf(view: RenderView): { x: number; y: number }[] {
  const { x, y, width, height } = view.pixelRect;
  return [
    { x, y },
    { x: x + width, y },
    { x, y: y + height },
    { x: x + width, y: y + height },
    { x: x + width * 0.3, y: y + height * 0.8 },
  ];
}

function exported(): void {
  expect(renderer.screenToRay).toBeTypeOf("function");
}

/** Where the ray under a point starts: on an orthographic camera not turned, the world point. */
function originOf(game: Game, x: number, y: number, viewportId?: string): Vec3 {
  return game.engine.run(() => renderer.screenToRay(x, y, viewportId)).origin;
}

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

describe("screenToRay", () => {
  it("a ray projects back to its pixel", async () => {
    exported();
    const game = await openGame({
      main: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 },
      map: { x: 0, y: 0, width: 0.25, height: 0.5 },
    });
    game.perspective({ position: { x: 3, y: 4, z: 9 }, rotation: { x: -0.4, y: 0.6, z: 0.2 } });
    game.orthographic({
      viewport: "map",
      zoom: 2,
      position: { x: -20, y: 15, z: 5 },
      rotation: { x: 0.3, y: -0.5, z: 0.7 },
    });
    await game.step();

    for (const id of ["main", "map"]) {
      const view = viewOf(game.engine, id);
      for (const pixel of cornersOf(view)) {
        const ray = game.engine.run(() => renderer.screenToRay(pixel.x, pixel.y, id));
        const { direction, origin } = ray;
        expect(Math.hypot(direction.x, direction.y, direction.z)).toBeCloseTo(1, 6);
        near(pixelOf(view, along(origin, direction, 10)), pixel);
        near(pixelOf(view, along(origin, direction, 100)), pixel);
      }
    }
    const [fromEye, fromPlane] = ["main", "map"].map((id) => {
      const view = viewOf(game.engine, id);
      return { view, ray: game.engine.run(() => renderer.screenToRay(10, 10, id)) };
    });
    if (!fromEye || !fromPlane) throw new Error("two views");
    near(fromEye.ray.origin, eyeOf(fromEye.view), 4);
    // On the camera plane: depth 0 for the view matrix.
    const { x, y, z } = fromPlane.ray.origin;
    expect(apply(fromPlane.view.viewMatrix, [x, y, z, 1])[2]).toBeCloseTo(0, 4);
  });

  it("world y goes up in perspective, down in orthographic", async () => {
    exported();
    const game = await openGame({ main: FULL, map: FULL });
    game.perspective({ position: { x: 0, y: 5, z: 10 } });
    game.orthographic({ viewport: "map", position: { x: 0, y: 5, z: 0 } });
    await game.step();
    // A point in the top half of the screen, cameras not turned.
    const [deep, flat] = ["main", "map"].map((id) =>
      game.engine.run(() => renderer.screenToRay(400, 100, id)),
    );
    // 2/3 of the way up a view of fov 60 degrees: up in the world.
    expect(deep?.direction.y).toBeCloseTo(0.3592, 4);
    // 200 pixels above the centre: under the camera in the world.
    expect(flat?.origin.y).toBeCloseTo(5 - 200, 9);
  });

  it("a following camera ray", async () => {
    exported();
    const game = await openGame({ main: { x: 0.5, y: 0, width: 0.5, height: 1 } });
    const Target = defineActor("RayTarget", definePrefab([]), (spot: Vec3 & { turn: Quat }) => {
      const transform = useTransform3D();
      transform.setPosition(spot.x, spot.y, spot.z);
      transform.setRotation(spot.turn.x, spot.turn.y, spot.turn.z, spot.turn.w);
      return {};
    });
    await game.engine.use(Target._plugin);
    const turn = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, Math.PI / 2);
    const target = game.engine.run(() => useActor(Target).spawn({ x: 30, y: 1, z: -20, turn }));
    const behind = game.perspective({ rotation: { x: -0.3, y: Math.PI / 2, z: 0 } });
    camera.setCameraFollow(game.engine, behind.id, target, {
      lerp: 1,
      offset: { y: 2, z: 6 },
      offsetSpace: "heading",
    });
    for (let frame = 0; frame < 3; frame += 1) await game.step();

    const view = viewOf(game.engine);
    near(eyeOf(view), { x: 36, y: 3, z: -20 }, 4);
    for (const pixel of cornersOf(view)) {
      const ray = game.engine.run(() => renderer.screenToRay(pixel.x, pixel.y));
      near(ray.origin, eyeOf(view), 4);
      near(pixelOf(view, along(ray.origin, ray.direction, 8)), pixel);
    }
  });

  it("a ray follows the drawn pose", async () => {
    exported();
    const game = await openGame();
    const lens = game.perspective({ position: { x: 0, y: 0, z: 10 } });
    await game.step();
    await game.step();
    const pixel = { x: 200, y: 150 };
    const drawn: { origin: number; eye: number; back: { x: number; y: number } }[] = [];
    game.engine.hooks.hook("engine:render", () => {
      const view = viewOf(game.engine);
      const ray = renderer.screenToRay(pixel.x, pixel.y);
      drawn.push({
        origin: ray.origin.x,
        eye: eyeOf(view).x,
        back: pixelOf(view, along(ray.origin, ray.direction, 5)),
      });
    });
    lens.place({ x: 10, y: 0, z: 10 });
    // One step and a half: drawn halfway between the last two steps.
    await game.engine.advance(DT * 1.5);

    const [frame] = drawn;
    if (!frame) throw new Error("no render");
    expect(frame.origin).toBeGreaterThan(1);
    expect(frame.origin).toBeLessThan(9);
    expect(frame.origin).toBeCloseTo(frame.eye, 4);
    near(frame.back, pixel);
  });

  it("a fractional viewport", async () => {
    exported();
    const game = await openGame({ main: { x: 1 / 3, y: 1 / 3, width: 0.5, height: 0.5 } });
    game.orthographic({ position: { x: 7, y: 11, z: 0 } });
    await game.step();

    // `placeRect`: x from round(800 / 3) = 267 to round(666.67) = 667, y from 200 to 500.
    const view = viewOf(game.engine);
    expect(view.pixelRect).toEqual({ x: 267, y: 200, width: 400, height: 300 });
    const at = (x: number, y: number) => originOf(game, x, y);
    near(at(267, 200), { x: 7 - 200, y: 11 - 150 }, 9);
    near(at(467, 350), { x: 7, y: 11 }, 9);
    near(at(667, 500), { x: 7 + 200, y: 11 + 150 }, 9);
    near(pixelOf(view, at(300, 210)), { x: 300, y: 210 });
  });

  it("a screen service of the game's own", async () => {
    exported();
    const handle = await createRealEngine({ variant: "light", maxEntities: 8, physicsHz: 60 });
    opened.push(handle);
    const { engine } = handle;
    await engine.use(
      renderer.RenderHostPlugin({ viewports: { right: { x: 0.5, y: 0, width: 0.5, height: 1 } } }),
    );
    // 400 x 600 CSS pixels a viewport, at density 2: no `ScreenPlugin`, so no size of the page.
    const info = { pixels: { width: 400, height: 600 }, dpr: 2, bounds: undefined };
    engine.provide("screenService", {
      devicePixelRatio: 2,
      registerBoundsProvider: () => {},
      hasBoundsProvider: () => false,
      computeBoundsFor: () => undefined,
      setContainerSize: () => {},
      getOrCreateInfo: () => info,
      removeViewport: () => {},
      computeAllBounds: () => {},
    });
    await engine.use(camera.CameraSystem());
    const Eye = defineActor("OwnScreenCamera", camera.OrthographicCameraPrefab, () => {
      camera.useCamera({ projection: "orthographic", viewport: "right" }).setPosition(50, 60);
      return {};
    });
    await engine.use(Eye._plugin);
    await engine.startExternal();
    engine.run(() => useActor(Eye).spawn());
    await engine.advance(DT);

    const at = (x: number, y: number) => engine.run(() => renderer.screenToRay(x, y)).origin;
    near(at(600, 300), { x: 50, y: 60 }, 9);
    near(at(400, 0), { x: -150, y: -240 }, 9);
  });

  it("a point picks its viewport", async () => {
    exported();
    const game = await openGame({
      p1: { x: 0, y: 0, width: 0.5, height: 1 },
      p2: { x: 0.5, y: 0, width: 0.5, height: 1 },
    });
    game.orthographic({ viewport: "p1", priority: 5, position: { x: 1000, y: 0, z: 0 } });
    game.orthographic({ viewport: "p2", position: { x: 2000, y: 0, z: 0 } });
    await game.step();
    /** The x of the answer: the x of the camera that answered, plus the offset from its centre. */
    const offset = (x: number, y: number, id?: string): number => originOf(game, x, y, id).x;

    expect(offset(0, 0)).toBeCloseTo(1000 - 200, 6);
    // The shared edge belongs to the viewport on its right.
    expect(offset(399, 0)).toBeCloseTo(1000 + 199, 6);
    expect(offset(400, 0)).toBeCloseTo(2000 - 200, 6);
    expect(offset(799, 599)).toBeCloseTo(2000 + 199, 6);
    // Right and bottom out: no viewport there, the highest priority, extrapolated.
    expect(offset(800, 300)).toBeCloseTo(1000 + 600, 6);
    expect(offset(600, 600)).toBeCloseTo(1000 + 400, 6);
    expect(offset(800, 600)).toBeCloseTo(1000 + 600, 6);
    expect(offset(801, 601)).toBeCloseTo(1000 + 601, 6);
    expect(offset(-1, 0)).toBeCloseTo(1000 - 201, 6);
    // A given viewport is extrapolated, whatever is under the point.
    expect(offset(0, 0, "p2")).toBeCloseTo(2000 - 600, 6);
    expect(offset(600, 0, "p1")).toBeCloseTo(1000 + 400, 6);

    // Drawn on top, over p1, with a lower priority: it holds the point.
    const viewports = game.engine.inject("viewportManager");
    viewports.set("inset", { x: 0, y: 0, width: 0.25, height: 0.25 });
    const inset = game.orthographic({
      viewport: "inset",
      priority: -1,
      position: { x: 3000, y: 0, z: 0 },
    });
    await game.step();
    expect(offset(100, 75)).toBeCloseTo(3000, 6);
    // With no active camera it holds nothing: the viewport under it answers.
    inset.setActive(false);
    await game.step();
    expect(offset(100, 75)).toBeCloseTo(1000 - 100, 6);
    // A viewport that was removed keeps a camera state, which counts no more.
    viewports.remove("p1");
    await game.step();
    expect(offset(100, 75)).toBeCloseTo(2000 - 500, 6);
  });

  it("a viewport of size 0 gives no NaN", async () => {
    exported();
    const game = await openGame({ main: FULL, map: FULL });
    game.perspective({ position: { x: 1, y: 2, z: 3 } });
    game.orthographic({ viewport: "map", position: { x: 4, y: 5, z: 6 } });
    await game.step();
    const sizes = [
      { width: 0, height: 0.5 },
      { width: 0.5, height: 0 },
      { width: 0, height: 0 },
    ];

    for (const size of sizes) {
      for (const id of ["main", "map"]) {
        game.engine.inject("viewportManager").set(id, { x: 0.5, y: 0.5, ...size });
        await game.step();
        for (const given of [id, undefined]) {
          const { origin, direction } = game.engine.run(() => renderer.screenToRay(10, 10, given));
          expect(Object.values(origin).every(Number.isFinite)).toBe(true);
          expect(Math.hypot(direction.x, direction.y, direction.z)).toBeCloseTo(1, 6);
        }
      }
    }
  });

  it("refusals by code", async () => {
    exported();
    const bare = await createRealEngine({ variant: "light", maxEntities: 8 });
    opened.push(bare);
    const game = await openGame({ main: FULL, empty: FULL });
    const lens = game.orthographic();
    await game.step();
    const codeOf = (engine: GwenEngine, run: () => unknown): unknown =>
      thrownBy(() => engine.run(run));
    const missing = { code: "RENDERER:UNAVAILABLE_CAMERA" };

    const ray = (engine: GwenEngine, id?: string): unknown =>
      codeOf(engine, () => renderer.screenToRay(0, 0, id));
    expect(ray(bare.engine)).toMatchObject(missing);
    expect(ray(game.engine, "empty")).toMatchObject({ ...missing, viewportId: "empty" });
    expect(ray(game.engine, "nowhere")).toMatchObject(missing);
    lens.setActive(false);
    await game.step();
    expect(ray(game.engine)).toMatchObject(missing);
    expect(ray(game.engine, "main")).toMatchObject(missing);
    // A camera of another provider, stored inactive, answers no point.
    game.engine.inject("cameraManager").set("empty", {
      worldTransform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
      projection: { type: "orthographic", zoom: 1, near: -1, far: 1 },
      viewportId: "empty",
      active: false,
      priority: 0,
    });
    expect(ray(game.engine, "empty")).toMatchObject(missing);
  });

  it("update, hook and outside a context", async () => {
    exported();
    const first = await openGame();
    const second = await openGame();
    first.orthographic({ position: { x: 10, y: 0, z: 0 } });
    second.orthographic({ position: { x: 20, y: 0, z: 0 } });
    const seen: number[] = [];
    const Probe = defineSystem("RayProbe", () => {
      const ask = (): void => {
        seen.push(renderer.screenToRay(400, 300).origin.x);
      };
      onUpdate(ask);
      useHook("ray:probe", ask);
    });

    for (const [game, x] of [
      [first, 10],
      [second, 20],
    ] as const) {
      // `CameraSystem` gives the cameras at the end of a step: none is known in the first one.
      await game.step();
      await game.engine.use(Probe());
      seen.length = 0;
      await game.step();
      await game.engine.hooks.callHook("ray:probe");
      expect(seen).toEqual([x, x]);
    }

    expect(thrownBy(() => renderer.screenToRay(0, 0))).toMatchObject({
      name: "GwenContextError",
      composable: "screenToRay",
    });
  });

  it("after replace, the first step of the new scene reads the camera that left", async () => {
    exported();
    const { engine, step } = await openGame();
    const Eye = defineActor("RaySceneCamera", camera.OrthographicCameraPrefab, () =>
      camera.useCamera({ projection: "orthographic", viewport: "main" }),
    );
    await engine.use(Eye._plugin);
    const seen: string[] = [];
    /** A scene that brings its camera at `x`; its system asks for a ray in `onUpdate`. */
    const sceneAt = (name: string, x: number) => {
      const Probe = defineSystem(`RayProbe${name}`, () => {
        onUpdate(() => {
          const thrown = thrownBy(() => {
            seen.push(`${name} ${renderer.screenToRay(400, 300).origin.x}`);
          });
          if (thrown instanceof renderer.UnavailableCameraError) seen.push(`${name} none`);
        });
      });
      return defineScene(name, () => {
        useSystem(Probe());
        const eye = useActor(Eye);
        onEnter(() => {
          engine.addComponent(eye.spawn(), camera.Camera, { x });
        });
      });
    };
    await runScenes(engine, [sceneAt("A", 100), sceneAt("B", 300)], "A");

    for (let i = 0; i < 3; i += 1) await step();
    expect(seen).toEqual(["A none", "A 100", "A 100"]);

    await engine.inject("scenes").replace("B");
    seen.length = 0;
    for (let i = 0; i < 2; i += 1) await step();
    expect(seen).toEqual(["B 100", "B 300"]);
  });
});

function worldExported(): void {
  expect(renderer.screenToWorld).toBeTypeOf("function");
}

/** The world point under a point of the game. */
function worldOf(engine: GwenEngine, x: number, y: number, viewportId?: string): Vec3 {
  return engine.run(() => renderer.screenToWorld(x, y, viewportId));
}

describe("screenToWorld", () => {
  it("screenToWorld projects back to its pixel", async () => {
    worldExported();
    const game = await openGame({
      main: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 },
      map: { x: 0.75, y: 0.5, width: 0.25, height: 0.5 },
    });
    const places = { main: { x: 100, y: 200, z: 5 }, map: { x: -20, y: 15, z: -3 } };
    game.orthographic({ zoom: 2, position: places.main, rotation: { x: 0, y: 0, z: 0.7 } });
    game.orthographic({ viewport: "map", position: places.map });
    await game.step();

    for (const id of ["main", "map"] as const) {
      const view = viewOf(game.engine, id);
      for (const pixel of cornersOf(view)) {
        const point = worldOf(game.engine, pixel.x, pixel.y, id);
        expect(point.z).toBe(places[id].z);
        near(pixelOf(view, point), pixel);
      }
      const { x, y, width, height } = view.pixelRect;
      expect(worldOf(game.engine, x + width / 2, y + height / 2, id)).toEqual(places[id]);
    }
  });

  it("screenToWorld divides by the zoom, y down", async () => {
    worldExported();
    const game = await openGame({ main: FULL, map: FULL });
    game.orthographic({ zoom: 2, position: { x: 5, y: 7, z: 0 } });
    game.orthographic({ viewport: "map", zoom: 0.5, position: { x: 5, y: 7, z: 0 } });
    await game.step();

    // 100 pixels right of the centre and 60 above it.
    near(worldOf(game.engine, 500, 240, "main"), { x: 5 + 50, y: 7 - 30 }, 9);
    near(worldOf(game.engine, 500, 240, "map"), { x: 5 + 200, y: 7 - 120 }, 9);
  });

  it("screenToWorld picks its viewport", async () => {
    worldExported();
    const game = await openGame({
      p1: { x: 0, y: 0, width: 0.5, height: 1 },
      p2: { x: 0.5, y: 0, width: 0.5, height: 1 },
    });
    game.orthographic({ viewport: "p1", priority: 5, position: { x: 1000, y: 0, z: 0 } });
    game.orthographic({ viewport: "p2", position: { x: 2000, y: 0, z: 0 } });
    await game.step();
    /** The x of the answer: the x of the camera that answered, plus the offset from its centre. */
    const offset = (x: number, y: number, id?: string): number => worldOf(game.engine, x, y, id).x;

    // In: the viewport under the point, whose left side belongs to it.
    expect(offset(399, 0)).toBeCloseTo(1000 + 199, 6);
    expect(offset(400, 0)).toBeCloseTo(2000 - 200, 6);
    // Out: the camera of the highest priority, extrapolated.
    expect(offset(801, 601)).toBeCloseTo(1000 + 601, 6);
    expect(offset(-1, 0)).toBeCloseTo(1000 - 201, 6);
    // A given viewport answers, in or out.
    expect(offset(100, 0, "p1")).toBeCloseTo(1000 - 100, 6);
    expect(offset(0, 0, "p2")).toBeCloseTo(2000 - 600, 6);
    expect(offset(600, 0, "p1")).toBeCloseTo(1000 + 400, 6);

    // Drawn on top, over p1, with a lower priority: it holds the point.
    game.engine.inject("viewportManager").set("inset", { x: 0, y: 0, width: 0.25, height: 0.25 });
    game.orthographic({ viewport: "inset", priority: -1, position: { x: 3000, y: 0, z: 0 } });
    await game.step();
    expect(offset(100, 75)).toBeCloseTo(3000, 6);
  });

  it("screenToWorld follows the drawn pose", async () => {
    worldExported();
    const game = await openGame();
    const lens = game.orthographic({ position: { x: 0, y: 0, z: 10 } });
    await game.step();
    await game.step();
    const pixel = { x: 400, y: 300 };
    const drawn: { point: Vec3; eye: Vec3; back: { x: number; y: number } }[] = [];
    game.engine.hooks.hook("engine:render", () => {
      const view = viewOf(game.engine);
      const point = renderer.screenToWorld(pixel.x, pixel.y);
      drawn.push({ point, eye: eyeOf(view), back: pixelOf(view, point) });
    });
    // Less than a quarter of the view: the step is blended, not cut.
    lens.place({ x: 100, y: 0, z: 10 });
    // One step and a half: drawn halfway between the last two steps.
    await game.engine.advance(DT * 1.5);

    const [frame] = drawn;
    if (!frame) throw new Error("no render");
    expect(frame.point.x).toBeGreaterThan(10);
    expect(frame.point.x).toBeLessThan(90);
    expect(frame.point.x).toBeCloseTo(frame.eye.x, 4);
    near(frame.back, pixel);
  });

  it("screenToWorld is finite at size 0", async () => {
    worldExported();
    const game = await openGame({ main: FULL, map: FULL });
    game.orthographic({ position: { x: 1, y: 2, z: 3 } });
    game.orthographic({ viewport: "map", zoom: 2, position: { x: 4, y: 5, z: 6 } });
    await game.step();
    const sizes = [
      { width: 0, height: 0.5 },
      { width: 0.5, height: 0 },
      { width: 0, height: 0 },
    ];

    for (const size of sizes) {
      for (const id of ["main", "map"]) {
        game.engine.inject("viewportManager").set(id, { x: 0.5, y: 0.5, ...size });
        await game.step();
        for (const given of [id, undefined]) {
          const point = worldOf(game.engine, 10, 10, given);
          expect(Object.values(point).map(Number.isFinite)).toEqual([true, true, true]);
        }
      }
    }
  });

  it("zoom 0 gives the camera place", async () => {
    const game = await openGame();
    const lens = game.orthographic({ position: { x: 4, y: 5, z: 6 } });
    lens.setZoom(0);
    await game.step();
    const place = { x: 4, y: 5, z: 6 };
    const sizes = [
      { width: 1, height: 1 },
      { width: 0, height: 0 },
    ];

    for (const size of sizes) {
      game.engine.inject("viewportManager").set("main", { x: 0, y: 0, ...size });
      await game.step();
      // A corner and the centre.
      for (const [x, y] of [
        [10, 10],
        [400, 300],
      ] as const) {
        expect(originOf(game, x, y)).toEqual(place);
        worldExported();
        expect(worldOf(game.engine, x, y)).toEqual(place);
      }
    }
  });

  it("screenToWorld refuses with no camera", async () => {
    worldExported();
    const bare = await createRealEngine({ variant: "light", maxEntities: 8 });
    opened.push(bare);
    const game = await openGame({ main: FULL, empty: FULL });
    const lens = game.orthographic();
    await game.step();
    const refused = (engine: GwenEngine, id?: string): unknown =>
      thrownBy(() => worldOf(engine, 0, 0, id));
    const missing = { code: "RENDERER:UNAVAILABLE_CAMERA" };

    expect(refused(bare.engine)).toMatchObject(missing);
    expect(refused(game.engine, "empty")).toMatchObject({ ...missing, viewportId: "empty" });
    expect(refused(game.engine, "nowhere")).toMatchObject(missing);
    lens.setActive(false);
    await game.step();
    expect(refused(game.engine)).toMatchObject(missing);
    expect(refused(game.engine, "main")).toMatchObject({ ...missing, viewportId: "main" });
  });

  it("screenToWorld refuses a perspective camera", async () => {
    worldExported();
    const game = await openGame();
    game.perspective({ position: { x: 0, y: 0, z: 10 } });
    await game.step();

    const thrown = thrownBy(() => worldOf(game.engine, 400, 300));
    expect(thrown).toBeInstanceOf(renderer.ScreenToWorldPerspectiveError);
    expect(thrown).toMatchObject({
      code: "RENDERER:SCREEN_TO_WORLD_PERSPECTIVE",
      projectionType: "perspective",
    });
  });

  it("screenToWorld outside a context", () => {
    worldExported();
    expect(thrownBy(() => renderer.screenToWorld(0, 0))).toMatchObject({
      name: "GwenContextError",
      composable: "screenToWorld",
    });
  });

  it("screenToWorld in onUpdate and useHook", async () => {
    worldExported();
    const first = await openGame();
    const second = await openGame();
    first.orthographic({ position: { x: 10, y: 0, z: 0 } });
    second.orthographic({ position: { x: 20, y: 0, z: 0 } });
    const seen: (number | string)[] = [];
    const Probe = defineSystem("WorldProbe", () => {
      const ask = (): void => {
        const thrown = thrownBy(() => {
          seen.push(renderer.screenToWorld(400, 300).x);
        });
        if (thrown instanceof renderer.UnavailableCameraError) seen.push(thrown.code);
      };
      onUpdate(ask);
      useHook("ray:probe", ask);
    });

    for (const [game, x] of [
      [first, 10],
      [second, 20],
    ] as const) {
      await game.engine.use(Probe());
      seen.length = 0;
      // `CameraSystem` gives the cameras at the end of a step: none is known in the first one.
      await game.step();
      await game.step();
      await game.engine.hooks.callHook("ray:probe");
      expect(seen).toEqual(["RENDERER:UNAVAILABLE_CAMERA", x, x]);
    }
  });

  it("screenToWorld after replace", async () => {
    worldExported();
    const { engine, step } = await openGame();
    const Eye = defineActor("WorldSceneCamera", camera.OrthographicCameraPrefab, () =>
      camera.useCamera({ projection: "orthographic", viewport: "main" }),
    );
    await engine.use(Eye._plugin);
    const seen: string[] = [];
    /** A scene that brings its camera at `x`; its system asks for a point in `onUpdate`. */
    const sceneAt = (name: string, x: number) => {
      const Probe = defineSystem(`WorldProbe${name}`, () => {
        onUpdate(() => {
          const thrown = thrownBy(() => {
            seen.push(`${name} ${renderer.screenToWorld(400, 300).x}`);
          });
          if (thrown instanceof renderer.UnavailableCameraError) seen.push(`${name} none`);
        });
      });
      return defineScene(name, () => {
        useSystem(Probe());
        const eye = useActor(Eye);
        onEnter(() => {
          engine.addComponent(eye.spawn(), camera.Camera, { x });
        });
      });
    };
    await runScenes(engine, [sceneAt("A", 100), sceneAt("B", 300)], "A");

    for (let i = 0; i < 3; i += 1) await step();
    expect(seen).toEqual(["A none", "A 100", "A 100"]);

    await engine.inject("scenes").replace("B");
    seen.length = 0;
    for (let i = 0; i < 2; i += 1) await step();
    expect(seen).toEqual(["B 100", "B 300"]);
  });
});
