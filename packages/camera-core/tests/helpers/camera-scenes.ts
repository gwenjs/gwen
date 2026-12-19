// packages/camera-core/tests/helpers/camera-scenes.ts
/**
 * @file Real engine, real scene runtime, real `CameraSystem`: scenes that make a camera through
 * `useCamera`. The engine is stopped by `closeEngines` of `camera-harness`.
 */

import { startScenes } from "@gwenjs/core/bootstrap";
import { defineScene } from "@gwenjs/core/scene";
import type { GwenSceneNavigator, EntityId, GwenSceneOptions } from "@gwenjs/schema";
import { expect } from "vitest";
import type { GwenEngine } from "#gwen/core";
import { defineActor, useActor } from "#gwen/actor";
import { OrthographicCameraPrefab } from "../../src/camera-prefabs.js";
import { useCamera, type Camera2DOpts } from "../../src/use-camera.js";
import { makeEngine } from "./camera-harness.js";

type SceneFactory = ReturnType<typeof defineScene>;

let sequence = 0;

/** What a scene made: the id of its camera, set when the scene is entered. */
export interface MadeCamera {
  id: EntityId | undefined;
}

/**
 * A scene named `name` that spawns one orthographic camera on `main` through `useCamera`.
 * `camera` adds to the camera options, `scene` is the scene options.
 */
export async function cameraScene(
  engine: GwenEngine,
  name: string,
  scene: GwenSceneOptions | undefined,
  camera: Partial<Omit<Camera2DOpts, "projection">> = {},
): Promise<{ scene: SceneFactory; made: MadeCamera }> {
  sequence += 1;
  const made: MadeCamera = { id: undefined };
  const Actor = defineActor(`ClockCamera${sequence}`, OrthographicCameraPrefab, () =>
    useCamera({ projection: "orthographic", viewport: "main", ...camera }),
  );
  await engine.use(Actor._plugin);
  const factory = defineScene(
    name,
    () => {
      made.id = useActor(Actor).spawn();
    },
    scene,
  );
  return { scene: factory, made };
}

/** An engine started for scenes, with `main` and `CameraSystem`. `options` adds to the defaults. */
export async function makeSceneEngine(
  options: Parameters<typeof makeEngine>[0] = {},
): Promise<GwenEngine> {
  const engine = await makeEngine(options);
  await engine.startExternal();
  return engine;
}

/** Enter `main` with every scene registered. */
export async function enterScene(
  engine: GwenEngine,
  main: string,
  ...scenes: SceneFactory[]
): Promise<void> {
  await startScenes(
    engine,
    (registry) => scenes.forEach((scene) => registry.register(scene)),
    main,
  );
}

/** The scene navigator of `engine`. A missing one fails here, on an assertion. */
export function navigatorOf(engine: GwenEngine): GwenSceneNavigator {
  const navigator = engine.tryInject("scenes");
  expect(navigator).toBeDefined();
  if (navigator === undefined) throw new Error("no scenes navigator was provided");
  return navigator;
}

/** The id a scene made. A scene that did not run fails here, on an assertion. */
export function idOf(made: MadeCamera): EntityId {
  expect(made.id, "the scene made a camera").toBeDefined();
  if (made.id === undefined) throw new Error("the scene made no camera");
  return made.id;
}
