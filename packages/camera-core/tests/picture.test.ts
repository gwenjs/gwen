// @vitest-environment happy-dom
/**
 * @file A camera with no place: its jump is not blended, and a picture with no fixed step draws
 * what no step has pushed yet. Real engine and scenes; `engine:render` reads the pictures.
 */
import { afterEach, describe, expect, it } from "vitest";
import { RENDERER_CONTRACT_VERSION, type SurfaceRendererService } from "@gwenjs/renderer-core";
import { addCameraShake, CameraPath, CameraShake } from "../src/index.js";
import { setCameraPath, setCameraViewport } from "../src/index.js";
import { makeTargets } from "./helpers/follow-target.js";
import {
  addCamera,
  cameraActor,
  closeGames,
  follow,
  openGame,
  pictures,
  show,
  startLevels,
  untilStep,
} from "./helpers/place.js";

afterEach(closeGames);

/** A frame too short for a fixed step, right after one with a step. */
const SHORT = 1 / 1000;

// A visible camera glides after a hero. `newcomer`: a lower camera with no place jumps meanwhile.
async function glidingPictures(newcomer?: "main" | "minimap"): Promise<string[]> {
  const engine = await openGame();
  const targets = await makeTargets(engine);
  const visible = addCamera(engine, { priority: 10, noPlace: 0 });
  await engine.startExternal();
  const hero = targets.spawn(0, 0);
  follow(engine, visible, hero, { lerp: 1 });
  const seen = pictures(engine);
  for (let frame = 1; frame <= 24; frame += 1) {
    targets.move(hero, frame * 4, 0);
    if (frame === 9 && newcomer !== undefined) {
      follow(engine, addCamera(engine, {}, newcomer), targets.spawn(100, 50));
    }
    await engine.advance(1 / 144);
  }
  return seen;
}

describe("the pictures of a camera with no place", () => {
  it("jump not blended", async () => {
    const engine = await openGame();
    const targets = await makeTargets(engine);
    // Under a quarter of the 800x600 view: the render history alone would blend it.
    const camera = addCamera(engine);
    await engine.startExternal();
    const seen = pictures(engine);
    await show(engine, 8, 1 / 144);
    follow(engine, camera, targets.spawn(100, 50));
    await show(engine, 8, 1 / 144);
    expect([...new Set(seen)]).toEqual(["0,0", "100,50"]);

    // A camera that the viewport does not show cuts nothing, and another viewport neither.
    const alone = await glidingPictures();
    expect(new Set(alone).size).toBeGreaterThan(12);
    expect(await glidingPictures("main")).toEqual(alone);
    expect(await glidingPictures("minimap")).toEqual(alone);
  });

  it("new camera drawn", async () => {
    // The very first picture, shorter than a step.
    const first = await openGame();
    const heroes = await makeTargets(first);
    const meadow = await cameraActor(first, { priority: 10 });
    const cave = await cameraActor(first, { priority: 0 });
    const scenes = await startLevels(first, heroes, [
      { name: "Meadow", camera: meadow, hero: { x: 400, y: 200 } },
      { name: "Cave", camera: cave, hero: { x: 2000, y: 100 } },
      { name: "Menu", camera: cave },
    ]);
    const seen = pictures(first);
    await show(first, 1, SHORT);
    expect(seen).toEqual(["400,200"]);

    // After a replace, the camera of the new scene, though the old one had a higher priority.
    await untilStep(first);
    await untilStep(first);
    await scenes.navigator().replace("Cave");
    seen.length = 0;
    await show(first, 1, SHORT);
    expect(first.frame.steps).toBe(0);
    expect(seen).toEqual(["2000,100"]);

    // A camera with no follow has its own place: a picture draws it as a step would.
    await untilStep(first);
    await scenes.navigator().replace("Menu");
    seen.length = 0;
    await show(first, 1, SHORT);
    expect(seen).toEqual(["0,0"]);

    const engine = await openGame();
    const targets = await makeTargets(engine);
    const top = addCamera(engine, { priority: 10, x: 100, noPlace: 0 });
    await engine.startExternal();
    const shown = pictures(engine);
    await untilStep(engine);
    // A lower priority does not take the viewport from a camera that is still there.
    const low = addCamera(engine, { priority: 0, x: 200, noPlace: 0 });
    await show(engine, 1, SHORT);
    expect(shown.at(-1)).toBe("100,0");
    // Its own destroyed camera gives the viewport to a new one, of any priority.
    await untilStep(engine);
    for (const gone of [top, low]) engine.destroyEntity(gone);
    addCamera(engine, { priority: -5, x: 300, noPlace: 0 });
    await show(engine, 1, SHORT);
    expect(shown.at(-1)).toBe("300,0");

    // A state that another writer set stays.
    await untilStep(engine);
    const cameras = engine.inject("cameraManager");
    const foreign = cameras.get("main");
    if (foreign === undefined) throw new Error("no camera on main");
    const other = { ...foreign, priority: 99 };
    cameras.set("main", other);
    addCamera(engine, { priority: 1, x: 500, noPlace: 0 });
    await show(engine, 1, SHORT);
    expect(cameras.get("main")).toBe(other);

    // A target that is not read yet: the camera is not pushed, the viewport is left alone.
    await untilStep(engine);
    const before = cameras.get("minimap");
    const waiting = addCamera(engine, {}, "minimap");
    follow(engine, waiting, targets.spawn(400, 200, 0, false));
    await show(engine, 1, SHORT);
    expect(before).toBeUndefined();
    expect(cameras.get("minimap")).toBeUndefined();

    // A new camera on a path starts no path on a picture: it is drawn where it is.
    const onPath = addCamera(engine, { priority: 2, x: 7, y: 8, noPlace: 0 }, "minimap");
    const waypoints = [{ position: { x: 50, y: 60, z: 0 }, duration: 1 }];
    setCameraPath(engine, onPath, { waypoints, elapsed: 0, opts: {} });
    engine.addComponent(onPath, CameraPath, { index: 0, progress: 0 });
    await show(engine, 1, SHORT);
    expect(cameras.get("minimap")?.worldTransform.position).toEqual({ x: 7, y: 8, z: 0 });
    expect(engine.getComponent(onPath, CameraPath)?.progress).toBe(0);

    // At equal priority a picture shows what the step shows: the last one in query order.
    const tie = await openGame();
    addCameraShake(tie, addCamera(tie, { x: 100, noPlace: 0 }), 0);
    await tie.startExternal();
    const tied = pictures(tie);
    await untilStep(tie);
    addCamera(tie, { x: 200, noPlace: 0 });
    await show(tie, 1, SHORT);
    await untilStep(tie);
    addCameraShake(tie, addCamera(tie, { x: 300, noPlace: 0 }), 0);
    await show(tie, 1, SHORT);
    expect([...new Set(tied)]).toEqual(["100,0", "300,0"]);
  });

  it("highest left drawn", async () => {
    const engine = await openGame();
    const top = addCamera(engine, { priority: 10, x: 100, noPlace: 0 });
    addCamera(engine, { priority: 5, x: 200, noPlace: 0 });
    await engine.startExternal();
    const seen = pictures(engine);
    await untilStep(engine);
    seen.length = 0;
    engine.destroyEntity(top);
    addCamera(engine, { priority: 0, x: 300, noPlace: 0 });
    await show(engine, 1, SHORT);
    expect(seen).toEqual(["200,0"]); // the hidden one, not blended from the destroyed one
  });

  it("pushed left alone", async () => {
    const engine = await openGame();
    const targets = await makeTargets(engine);
    const shaken = addCamera(engine, { x: 100, noPlace: 0 });
    await engine.startExternal();
    const events: string[] = [];
    engine.hooks.hook("camera:activate", ({ viewportId }) => void events.push(`on ${viewportId}`));
    engine.hooks.hook("camera:switch", ({ viewportId }) => void events.push(`to ${viewportId}`));
    const hero = targets.spawn(400, 200);
    follow(engine, shaken, hero);
    addCameraShake(engine, shaken, 1, { decay: 0.5, maxOffset: 40 });
    await untilStep(engine);
    const cameras = engine.inject("cameraManager");
    const pushed = cameras.get("main");
    const trauma = engine.getComponent(shaken, CameraShake)?.trauma;
    events.length = 0;

    const minimap = addCamera(engine, { x: 50, noPlace: 0 });
    setCameraViewport(engine, minimap, "minimap");
    await show(engine, 2, SHORT);
    expect(cameras.get("minimap")?.worldTransform.position.x).toBe(50);
    expect(cameras.get("main")).toBe(pushed);
    expect(engine.getComponent(shaken, CameraShake)?.trauma).toBe(trauma);
    expect(events).toEqual([]);
    await untilStep(engine);
    expect(events).toEqual(["on minimap"]);

    // A camera that takes the viewport on a picture switches once, at the next step.
    await untilStep(engine);
    events.length = 0;
    addCamera(engine, { priority: 10, x: 300, noPlace: 0 });
    await show(engine, 2, SHORT);
    expect(cameras.get("main")?.worldTransform.position.x).toBe(300);
    expect(events).toEqual([]);
    await untilStep(engine);
    await untilStep(engine);
    expect(events).toEqual(["to main"]);
  });

  it("woken drawn first", async () => {
    const engine = await openGame();
    const targets = await makeTargets(engine);
    const low = await cameraActor(engine, { priority: 0 });
    const high = await cameraActor(engine, { priority: 10 });
    const scenes = await startLevels(engine, targets, [
      { name: "Town", camera: low, hero: { x: 400, y: 200 }, keepAlive: true },
      { name: "House", camera: high, hero: { x: 2000, y: 100 } },
    ]);
    const seen = pictures(engine);
    await untilStep(engine);

    await scenes.navigator().push("House");
    await untilStep(engine);
    await untilStep(engine);
    await scenes.navigator().back();
    seen.length = 0;
    await show(engine, 1, SHORT);
    expect(engine.frame.steps).toBe(0);
    expect(seen).toEqual(["400,200"]);

    // Back before any step: the picture of House took the viewport, Town takes it again.
    await untilStep(engine);
    await scenes.navigator().push("House");
    seen.length = 0;
    await show(engine, 1, SHORT);
    await scenes.navigator().back();
    await show(engine, 1, SHORT);
    expect(seen).toEqual(["2000,100", "400,200"]);

    // `active` 0, a step, then 1.
    const town = scenes.entered.get("Town");
    if (town === undefined) throw new Error("Town was not entered");
    const handle = low._instances.get(town.camera)?.api?.camera;
    handle?.setActive(false);
    await untilStep(engine);
    handle?.setActive(true);
    seen.length = 0;
    await show(engine, 1, SHORT);
    expect(engine.frame.steps).toBe(0);
    expect(seen).toEqual(["400,200"]);
  });

  it("surface renderer sees it", async () => {
    let hook: string[] = [];
    const engine = await openGame(60, (early) => (hook = pictures(early)));
    const surface: string[] = [];
    const layer = document.createElement("canvas");
    const renderer: SurfaceRendererService = {
      name: "renderer:seen",
      contractVersion: RENDERER_CONTRACT_VERSION,
      kind: "surface",
      layers: { world: { order: 0, coordinate: "world" } },
      mount: () => {},
      unmount: () => {},
      resize: () => {},
      getLayerElement: () => layer,
      renderViews: ([view]) => void surface.push(`${view?.viewMatrix[12]},${view?.viewMatrix[13]}`),
    };
    engine.inject("layerManager").register(renderer);
    addCamera(engine, { x: 400, y: 200, noPlace: 0 });
    await engine.startExternal();
    await show(engine, 1, SHORT);
    expect(engine.frame.steps).toBe(0);
    expect({ surface, hook }).toEqual({ surface: ["-400,-200"], hook: ["400,200"] });

    await engine.unuse("CameraSystem");
    setCameraViewport(engine, addCamera(engine, { x: 5, noPlace: 0 }), "minimap");
    await show(engine, 1, SHORT);
    expect(engine.inject("cameraManager").get("minimap")).toBeUndefined();
  });
});
