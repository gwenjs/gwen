/** @file Real engine, `CameraCorePlugin`, 800x600, two viewports. `closeGames` disposes. */
import { createRealEngine, startScenes, type RealEngineHandle } from "@gwenjs/core/testing";
import {
  readCameraPose,
  RenderHostPlugin,
  ScreenPlugin,
  StaticSizeProvider,
} from "@gwenjs/renderer-core";
import type { EntityId, GwenEngine } from "#gwen/core";
import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineScene, onEnter, useScenes } from "#gwen/scene";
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

export async function openGame(
  physicsHz = 60,
  early?: (engine: GwenEngine) => void, // what a plugin that comes before camera-core does
  size: { width: number; height: number } = { width: 800, height: 600 }, // of the view
): Promise<GwenEngine> {
  const h = await createRealEngine({ variant: "light", maxEntities: 64, scenes: true, physicsHz });
  opened.push(h);
  const { engine } = h;
  await engine.use(RenderHostPlugin({ viewports: { main: FULL, minimap: FULL } }));
  await engine.use(ScreenPlugin({ sizeProvider: StaticSizeProvider(size) }));
  early?.(engine);
  await engine.use(CameraCorePlugin());
  return engine;
}

export async function show(engine: GwenEngine, count: number, dt = 1 / 60): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) await engine.advance(dt);
}

export async function untilStep(engine: GwenEngine): Promise<void> {
  do await engine.advance(1 / 144);
  while (engine.frame.steps === 0);
}

const rounded = (value: number): number => Math.round(value * 10) / 10;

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

type CameraFields = Partial<
  Record<"active" | "projectionType" | "priority" | "x" | "y" | "rotY" | "noPlace", number>
>;

export function addCamera(
  engine: GwenEngine,
  fields: CameraFields = {},
  viewport = "main",
): EntityId {
  const id = engine.createEntity();
  const base = { active: 1, priority: 0, projectionType: 0, noPlace: 1 };
  const at = { x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0 };
  const lens = { zoom: 1, fov: 1, near: 0.1, far: 1000 };
  const camera = { ...base, ...at, ...lens, ...fields };
  engine.addComponent(id, Camera, camera);
  setCameraViewport(engine, id, viewport);
  return id;
}

export type CameraActorSpec = { kind?: TargetKind; priority?: number; noPlace?: boolean };

type CameraArgs = { at?: { x: number; y: number } } | undefined;

export async function cameraActor(engine: GwenEngine, spec: CameraActorSpec = {}) {
  const { kind = "2d", priority = 0, noPlace = true } = spec;
  const viewport = "main";
  const base = kind === "3d" ? PerspectiveCameraPrefab : OrthographicCameraPrefab;
  const asked = { def: Camera, defaults: { noPlace: 1 } };
  const prefab = noPlace ? definePrefab([base, asked]) : definePrefab([base]);
  const actor = defineActor(`PlaceCamera${names++}`, prefab, (args: CameraArgs) => {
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

export type Targets = Awaited<ReturnType<typeof makeTargets>>;

export interface Level {
  name: string;
  camera: CameraActor;
  hero?: { x: number; y: number; z?: number };
  opts?: FollowOpts;
  keepAlive?: boolean;
  /** Runs in `onEnter`, after the camera and its hero are spawned. */
  onSpawn?: (camera: EntityId) => void;
}

type Entered = Map<string, { hero: EntityId | undefined; camera: EntityId }>;

export async function startLevels(
  engine: GwenEngine,
  targets: Targets,
  levels: readonly Level[],
): Promise<{ navigator(): GwenSceneNavigator; entered: Entered }> {
  let navigator: GwenSceneNavigator | undefined;
  const entered: Entered = new Map();
  const scene = (level: Level) =>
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
          level.onSpawn?.(camera);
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
