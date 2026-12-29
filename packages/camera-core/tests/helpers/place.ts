/**
 * @file What the "camera with no place" tests share. Real WASM engine, real `CameraCorePlugin`,
 * a view of 800x600, two viewports, and cameras opened through the public API. Every engine
 * opened here is disposed by `closeGames`, called from the test's `afterEach`.
 */
import { createRealEngine, startScenes, type RealEngineHandle } from "@gwenjs/core/testing";
import {
  readCameraPose,
  RenderHostPlugin,
  ScreenPlugin,
  StaticSizeProvider,
} from "@gwenjs/renderer-core";
import type { EntityId, GwenEngine } from "#gwen/core";
import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineScene, onEnter, useScenes, type SceneDefinition } from "#gwen/scene";
import type { GwenSceneNavigator } from "@gwenjs/schema";
import {
  Camera,
  CameraCorePlugin,
  OrthographicCameraPrefab,
  PerspectiveCameraPrefab,
  setCameraFollow,
  setCameraViewport,
  useCamera,
  type Camera2DHandle,
  type Camera3DHandle,
  type FollowOpts,
} from "../../src/index.js";
import { makeTargets, type TargetKind } from "./follow-target.js";

const opened: RealEngineHandle[] = [];
let names = 0;

export async function closeGames(): Promise<void> {
  for (const handle of opened.splice(0)) await handle.dispose();
}

const FULL = { x: 0, y: 0, width: 1, height: 1 };

/** A real engine, not started: register actors and scenes, then `engine.startExternal()`. */
export async function openGame(physicsHz = 60): Promise<GwenEngine> {
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    scenes: true,
    physicsHz,
  });
  opened.push(handle);
  const { engine } = handle;
  await engine.use(RenderHostPlugin({ viewports: { main: FULL, minimap: FULL } }));
  await engine.use(ScreenPlugin({ sizeProvider: StaticSizeProvider({ width: 800, height: 600 }) }));
  await engine.use(CameraCorePlugin());
  return engine;
}

/** `count` display frames of `dt` seconds. */
export async function show(engine: GwenEngine, count: number, dt = 1 / 60): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) await engine.advance(dt);
}

/** Display frames of 1/144 s up to the next one with a step: a short frame after it has none. */
export async function untilStep(engine: GwenEngine): Promise<void> {
  do await engine.advance(1 / 144);
  while (engine.frame.steps === 0);
}

function rounded(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * What each picture from now on draws for `viewport`: `"x,y"`, `"x,y,z"` when z is not 0, or
 * `"none"` without a camera state.
 */
export function pictures(engine: GwenEngine, viewport = "main"): string[] {
  const seen: string[] = [];
  engine.hooks.hook("engine:render", () => {
    const state = engine.inject("cameraManager").get(viewport);
    if (state === undefined) {
      seen.push("none");
      return;
    }
    const [x, y, z] = readCameraPose(engine, state);
    const flat = `${rounded(x)},${rounded(y)}`;
    seen.push(z === 0 ? flat : `${flat},${rounded(z)}`);
  });
  return seen;
}

export interface CameraFields {
  projectionType?: number;
  priority?: number;
  x?: number;
  y?: number;
  noPlace?: number;
}

/** A camera on `viewport`, with no place unless `fields.noPlace` says otherwise. */
export function addCamera(
  engine: GwenEngine,
  fields: CameraFields = {},
  viewport = "main",
): EntityId {
  const id = engine.createEntity();
  const camera = {
    active: 1,
    priority: 0,
    projectionType: 0,
    x: 0,
    y: 0,
    z: 0,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    zoom: 1,
    fov: 1,
    near: 0.1,
    far: 1000,
    noPlace: 1,
    ...fields,
  };
  engine.addComponent(id, Camera, camera);
  setCameraViewport(engine, id, viewport);
  return id;
}

/** `noPlace` as the component stores it. */
export function noPlaceOf(engine: GwenEngine, camera: EntityId): unknown {
  const fields: Record<string, unknown> | undefined = engine.getComponent(camera, Camera);
  return fields?.["noPlace"];
}

/** What a camera actor is spawned with: a place it takes through `setPosition`. */
export interface CameraArgs {
  at?: { x: number; y: number };
}

export interface CameraActorSpec {
  kind?: TargetKind;
  priority?: number;
  viewport?: string;
  /** `false` keeps the camera-core prefab as it ships: the author says nothing. */
  noPlace?: boolean;
}

/** A camera actor on the camera-core prefab, opened with `useCamera`. Registered in `engine`. */
export async function cameraActor(engine: GwenEngine, spec: CameraActorSpec = {}) {
  const { kind = "2d", priority = 0, viewport = "main", noPlace = true } = spec;
  const base = kind === "3d" ? PerspectiveCameraPrefab : OrthographicCameraPrefab;
  const asked = { def: Camera, defaults: { noPlace: 1 } };
  const prefab = noPlace ? definePrefab([base, asked]) : definePrefab([base]);
  const actor = defineActor(`PlaceCamera${names++}`, prefab, (args: CameraArgs | undefined) => {
    let camera: Camera2DHandle | Camera3DHandle;
    if (kind === "3d") {
      camera = useCamera({ projection: "perspective", priority, viewport });
      if (args?.at) camera.setPosition(args.at.x, args.at.y, 0);
    } else {
      camera = useCamera({ projection: "orthographic", priority, viewport });
      if (args?.at) camera.setPosition(args.at.x, args.at.y);
    }
    return { camera };
  });
  await engine.use(actor._plugin);
  return actor;
}

export type CameraActor = Awaited<ReturnType<typeof cameraActor>>;

export function follow(
  engine: GwenEngine,
  camera: EntityId,
  target: EntityId,
  opts: FollowOpts = { lerp: 0.1 },
): void {
  setCameraFollow(engine, camera, target, opts);
}

/** The transform actors the cameras of a scene follow. */
export type Targets = Awaited<ReturnType<typeof makeTargets>>;

export interface Level {
  name: string;
  camera: CameraActor;
  /** The pose of the hero, and of the camera that follows it. None: a camera with no follow. */
  hero?: { x: number; y: number; z?: number };
  opts?: FollowOpts;
  keepAlive?: boolean;
}

export interface Scenes {
  /** The navigator, once a level was entered. */
  navigator(): GwenSceneNavigator;
  /** What the last fresh entry of a level spawned. */
  entered: Map<string, { hero: EntityId | undefined; camera: EntityId }>;
}

/** Registers `levels` and starts the first one, then starts the engine. */
export async function startLevels(
  engine: GwenEngine,
  targets: Targets,
  levels: readonly Level[],
): Promise<Scenes> {
  let navigator: GwenSceneNavigator | undefined;
  const entered: Scenes["entered"] = new Map();
  const scene = (level: Level): SceneDefinition =>
    defineScene(
      level.name,
      () => {
        navigator = useScenes();
        const heroes = useActor(targets.actor);
        const cameras = useActor(level.camera);
        onEnter((_params, info) => {
          if (info?.fresh === false) return;
          const camera = cameras.spawn();
          let hero: EntityId | undefined;
          if (level.hero) {
            hero = heroes.spawn({ z: 0, ...level.hero });
            follow(engine, camera, hero, level.opts);
          }
          entered.set(level.name, { hero, camera });
        });
      },
      { keepAlive: level.keepAlive === true },
    );
  await startScenes(
    engine,
    (registry) => {
      for (const level of levels) registry.register(scene(level));
    },
    levels[0]?.name ?? "",
  );
  await engine.startExternal();
  return {
    navigator: () => {
      if (navigator === undefined) throw new Error("no level was entered");
      return navigator;
    },
    entered,
  };
}
