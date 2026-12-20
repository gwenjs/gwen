// packages/integration/tests/camera-clock-scenes.test.ts
/**
 * @file The camera clock under real scenes: a real shake of a modal camera lasts 1 s of real time
 * whatever the frame rate, and a camera takes its clock from the scene that makes it. The scene
 * runtime starts through the scene driver fixture: camera-core tests may not import it.
 */

import { afterEach, describe, expect, it } from "vitest";
import * as camera from "@gwenjs/camera-core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { RenderHostPlugin, ScreenPlugin } from "@gwenjs/renderer-core";
import type { EntityId, GwenSceneNavigator, GwenSceneOptions } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import { defineActor, useActor } from "#gwen/actor";
import { defineScene, onEnter } from "#gwen/scene";
import { runScenes } from "./fixtures/scene-driver/index";

const opened: RealEngineHandle[] = [];
let sequence = 0;

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

/** A real engine with the scene runtime, the render host, `main` and `CameraSystem`. */
async function openEngine(physicsHz?: number): Promise<GwenEngine> {
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 100,
    scenes: true,
    ...(physicsHz === undefined ? {} : { physicsHz }),
  });
  opened.push(handle);
  const { engine } = handle;
  await engine.use(RenderHostPlugin());
  await engine.use(ScreenPlugin());
  engine.inject("viewportManager").set("main", { x: 0, y: 0, width: 1, height: 1 });
  await engine.use(camera.CameraSystem());
  await engine.startExternal();
  return engine;
}

/** What a scene made: the id of its camera, set when the scene is entered. */
interface Made {
  id: EntityId | undefined;
}

/** A scene that spawns one orthographic camera on `main` through `useCamera`. */
async function cameraScene(
  engine: GwenEngine,
  name: string,
  scene: GwenSceneOptions | undefined,
  options: { priority?: number; clock?: "sim" | "real" } = {},
) {
  sequence += 1;
  const made: Made = { id: undefined };
  const Actor = defineActor(`SceneCamera${sequence}`, camera.OrthographicCameraPrefab, () =>
    camera.useCamera({ projection: "orthographic", viewport: "main", ...options }),
  );
  await engine.use(Actor._plugin);
  const factory = defineScene(
    name,
    () => {
      const actor = useActor(Actor);
      onEnter(() => {
        made.id = actor.spawn();
      });
    },
    scene,
  );
  return { scene: factory, made };
}

function navigatorOf(engine: GwenEngine): GwenSceneNavigator {
  const navigator = engine.tryInject("scenes");
  expect(navigator).toBeDefined();
  if (navigator === undefined) throw new Error("no scenes navigator was provided");
  return navigator;
}

function idOf(made: Made): EntityId {
  expect(made.id, "the scene made a camera").toBeDefined();
  if (made.id === undefined) throw new Error("the scene made no camera");
  return made.id;
}

/** `getCameraClock`, or the name of the export that is missing: a failure on an assertion. */
function clockOf(engine: GwenEngine, id: EntityId): string | undefined {
  return typeof camera.getCameraClock === "function"
    ? camera.getCameraClock(engine, id)
    : "getCameraClock is not exported";
}

/** The clock of the camera of a normal `Level` scene, and of the one the pushed `Over` scene made. */
async function clocksOf(
  over: GwenSceneOptions | undefined,
  options: { clock?: "sim" | "real" } = {},
) {
  const engine = await openEngine();
  const level = await cameraScene(engine, "Level", undefined);
  const overlay = await cameraScene(engine, "Over", over, options);
  await runScenes(engine, [level.scene, overlay.scene], "Level");
  await navigatorOf(engine).push("Over");
  return { level: clockOf(engine, idOf(level.made)), over: clockOf(engine, idOf(overlay.made)) };
}

describe("camera clock under scenes", () => {
  it("real shake under a modal lasts 0.97-1.0 s at 30, 60, 144 fps", async () => {
    const lasted: Record<number, number> = {};
    for (const fps of [30, 60, 144]) {
      const engine = await openEngine(60);
      const level = await cameraScene(engine, "Level", undefined);
      const pause = await cameraScene(engine, "Pause", { overlay: "modal" }, { priority: 10 });
      await runScenes(engine, [level.scene, pause.scene], "Level");
      await navigatorOf(engine).push("Pause");
      await engine.advance(1 / fps);
      expect(engine.time.simulationPaused).toBe(true);

      camera.addCameraShake(engine, idOf(pause.made), 1, { decay: 1 });
      let shaking = 0;
      for (let frame = 0; frame < 3 * fps; frame += 1) {
        await engine.advance(1 / fps);
        if (engine.inject("cameraManager").get("main")?.worldTransform.position.x !== 0) {
          shaking += 1;
        }
      }
      lasted[fps] = shaking / fps;
    }

    for (const fps of [30, 60, 144]) {
      expect(lasted[fps], `${fps} fps`).toBeGreaterThanOrEqual(0.97);
      expect(lasted[fps], `${fps} fps`).toBeLessThanOrEqual(1);
    }
  });

  it("modal reads real, normal and passthrough read sim, explicit clock wins", async () => {
    expect(await clocksOf({ overlay: "modal" })).toEqual({ level: "sim", over: "real" });
    expect(await clocksOf({ overlay: "passthrough" })).toEqual({ level: "sim", over: "sim" });
    expect(await clocksOf({ overlay: "modal", clock: "sim" })).toEqual({
      level: "sim",
      over: "sim",
    });
    // An explicit `"sim"` wins over a modal scene.
    expect(await clocksOf({ overlay: "modal" }, { clock: "sim" })).toEqual({
      level: "sim",
      over: "sim",
    });
    // An explicit `"real"` wins over a normal scene.
    expect(await clocksOf({ overlay: "passthrough" }, { clock: "real" })).toEqual({
      level: "sim",
      over: "real",
    });
  });
});
