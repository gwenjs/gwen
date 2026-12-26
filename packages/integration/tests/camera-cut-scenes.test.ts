/**
 * @file A scene that replaces another brings its own camera: the next frame is drawn there, with
 * no place in between. Real scenes, `CameraSystem` and render host.
 */
import { afterEach, describe, expect, it } from "vitest";
import * as camera from "@gwenjs/camera-core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import {
  RenderHostPlugin,
  ScreenPlugin,
  StaticSizeProvider,
  writeCameraViews,
  type RenderView,
} from "@gwenjs/renderer-core";
import type { GwenEngine } from "#gwen/core";
import { defineActor, useActor } from "#gwen/actor";
import { defineScene, onEnter } from "#gwen/scene";
import { runScenes } from "./fixtures/scene-driver/index";

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

/** A real engine with the scene runtime, a view 1600 wide and `CameraSystem`. */
async function openEngine(): Promise<GwenEngine> {
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 32,
    scenes: true,
    physicsHz: 60,
  });
  opened.push(handle);
  const { engine } = handle;
  await engine.use(RenderHostPlugin());
  await engine.use(
    ScreenPlugin({ sizeProvider: StaticSizeProvider({ width: 1600, height: 900 }) }),
  );
  await engine.use(camera.CameraSystem());
  await engine.startExternal();
  return engine;
}

/** A scene that spawns one orthographic camera on `main`, at `x`. */
async function cameraScene(engine: GwenEngine, name: string, x: number) {
  const Actor = defineActor(`CutCamera${name}`, camera.OrthographicCameraPrefab, () =>
    camera.useCamera({ projection: "orthographic", viewport: "main" }),
  );
  await engine.use(Actor._plugin);
  return defineScene(name, () => {
    const actor = useActor(Actor);
    onEnter(() => engine.addComponent(actor.spawn(), camera.Camera, { x }));
  });
}

/** The x of the view of every render, from now on. */
function drawnX(engine: GwenEngine): number[] {
  const drawn: number[] = [];
  const slot: RenderView = {
    viewportId: "",
    eye: "none",
    viewMatrix: new Float32Array(16),
    projectionMatrix: new Float32Array(16),
    pixelRect: { x: 0, y: 0, width: 0, height: 0 },
  };
  engine.hooks.hook("engine:render", () => {
    if (writeCameraViews(engine, [slot]) > 0) drawn.push(0 - (slot.viewMatrix[12] ?? 0));
  });
  return drawn;
}

describe("camera cut under scenes", () => {
  it("a scene replace cuts", async () => {
    const engine = await openEngine();
    const scenes = [await cameraScene(engine, "A", 0), await cameraScene(engine, "B", 300)];
    await runScenes(engine, scenes, "A");
    const drawn = drawnX(engine);
    for (let i = 0; i < 12; i += 1) await engine.advance(1 / 144);
    expect(drawn.at(-1)).toBe(0);

    await engine.inject("scenes").replace("B");
    for (let i = 0; i < 12; i += 1) await engine.advance(1 / 144);

    // 300 is under a quarter of the view: only the switch of camera cuts.
    expect(drawn.filter((x) => x !== 0 && x !== 300)).toEqual([]);
    expect(drawn.at(-1)).toBe(300);
  });
});
