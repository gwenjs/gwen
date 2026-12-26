/**
 * @file Test support for the camera cut and pose tests.
 *
 * Real engine, real `RenderHostPlugin` and `ScreenPlugin`, real `advance`. A test plugin writes
 * the camera of each step through the public `cameraManager` service and reads it back inside
 * `engine:render`: the view matrix of `writeCameraViews`, and the tuple of `readCameraPose`.
 */
import { createEngine } from "@gwenjs/core/node";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { CameraState, GwenPlugin, GwenPluginEngine } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import * as rendererCore from "../../src/index.js";
import { ScreenPlugin } from "../../src/screen-plugin.js";
import { StaticSizeProvider } from "../../src/screen-size-providers.js";
import type { RenderView } from "../../src/types.js";

/** The camera of one fixed step. Absent values are 0, the zoom is 1. */
export interface Step {
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  readonly roll?: number;
  readonly zoom?: number;
  readonly perspective?: boolean;
  readonly pixelPerfect?: boolean;
}

/** The pose a view matrix holds. The rigs only roll, so yaw and pitch stay 0. */
export interface Drawn {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly roll: number;
}

/** What one `engine:render` drew, per viewport. */
export interface Frame {
  /** Fixed steps run before this render. */
  readonly steps: number;
  readonly views: Readonly<Record<string, Drawn>>;
  /** A copy of what `readCameraPose` gave. `undefined`: the export is missing. */
  readonly poses: Readonly<Record<string, readonly number[] | undefined>>;
}

export interface RigOptions {
  readonly physicsHz?: number;
  /** Size of the container in CSS pixels. Default 800 x 600. */
  readonly size?: { readonly width: number; readonly height: number };
  /** Viewports side by side, each as wide as the others. Default `["main"]`. */
  readonly viewports?: readonly string[];
  /** Emits `camera:switch` for `viewportId` in the step of index `step`. */
  readonly switchAt?: { readonly step: number; readonly viewportId: string };
}

export interface Rig {
  readonly engine: GwenEngine;
  readonly frames: Frame[];
  /** Advance `count` displays of `1 / hz` seconds. */
  run(count: number, hz: number): Promise<void>;
  /** The pose drawn by the last render for `viewportId`. */
  last(viewportId?: string): Drawn;
}

const engines: GwenEngine[] = [];

/** Stop every engine the rigs started. */
export async function disposeRigs(): Promise<void> {
  for (const engine of engines.splice(0)) await engine.stop();
}

/** A bare started engine, with no render host. It is stopped by {@link disposeRigs}. */
export async function bareEngine(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 8 });
  engines.push(engine);
  await engine.startExternal();
  return engine;
}

export function stateOf(step: Step, viewportId = "main"): CameraState {
  return {
    worldTransform: {
      position: { x: step.x ?? 0, y: step.y ?? 0, z: step.z ?? 0 },
      rotation: { x: 0, y: 0, z: step.roll ?? 0 },
    },
    projection: step.perspective
      ? { type: "perspective", fov: 1, near: 0.1, far: 100 }
      : { type: "orthographic", zoom: step.zoom ?? 1, near: -1, far: 1 },
    viewportId,
    active: true,
    priority: 0,
    ...(step.pixelPerfect === undefined ? {} : { pixelPerfect: step.pixelPerfect }),
  };
}

/** `readCameraPose` copied, or `undefined` while the export is missing: a failure on an assertion. */
export function poseOf(
  engine: Pick<GwenPluginEngine, "tryInject" | "frame">,
  camera: CameraState,
): readonly number[] | undefined {
  return typeof rendererCore.readCameraPose === "function"
    ? [...rendererCore.readCameraPose(engine, camera)]
    : undefined;
}

/** The camera pose behind a view matrix with no yaw and no pitch. */
function decode(view: Float32Array): Drawn {
  const cos = view[0] ?? 0;
  const sin = view[4] ?? 0;
  const tx = view[12] ?? 0;
  const ty = view[13] ?? 0;
  return {
    x: 0 - (cos * tx - sin * ty),
    y: 0 - (sin * tx + cos * ty),
    z: 0 - (view[14] ?? 0),
    roll: Math.atan2(sin, cos),
  };
}

function makeSlot(): RenderView {
  return {
    viewportId: "",
    eye: "left",
    viewMatrix: new Float32Array(16),
    projectionMatrix: new Float32Array(16),
    pixelRect: { x: -1, y: -1, width: -1, height: -1 },
  };
}

function rigPlugin(
  path: (step: number, viewportId: string) => Step,
  options: RigOptions,
  frames: Frame[],
): GwenPlugin {
  const viewports = options.viewports ?? ["main"];
  return definePlugin({ provides: [] }, () => ({
    name: "test:camera-rig",
    requires: { services: ["cameraManager", "screenService"] },
    setup(engine: GwenPluginEngine) {
      const cameras = engine.inject("cameraManager");
      let steps = 0;
      engine.hooks.hook("engine:tick", () => {
        cameras.clearFrame();
        for (const id of viewports) cameras.set(id, stateOf(path(steps, id), id));
        const change = options.switchAt;
        if (change !== undefined && change.step === steps) {
          void engine.hooks.callHook("camera:switch", {
            viewportId: change.viewportId,
            from: engine.createEntity(),
            to: engine.createEntity(),
          });
        }
        steps += 1;
      });
      engine.hooks.hook("engine:render", () => {
        const slots = viewports.map(makeSlot);
        const written = rendererCore.writeCameraViews(engine, slots);
        const views: Record<string, Drawn> = {};
        const poses: Record<string, readonly number[] | undefined> = {};
        for (const slot of slots.slice(0, written)) {
          const camera = cameras.get(slot.viewportId);
          if (camera === undefined) continue;
          views[slot.viewportId] = decode(slot.viewMatrix);
          poses[slot.viewportId] = poseOf(engine, camera);
        }
        frames.push({ steps, views, poses });
      });
    },
  }))();
}

export async function makeRig(
  path: (step: number, viewportId: string) => Step,
  options: RigOptions = {},
): Promise<Rig> {
  const engine = await createEngine({ maxEntities: 32, physicsHz: options.physicsHz ?? 60 });
  engines.push(engine);
  const viewports = options.viewports ?? ["main"];
  await engine.use(
    rendererCore.RenderHostPlugin({
      viewports: Object.fromEntries(
        viewports.map((id, index) => [
          id,
          { x: index / viewports.length, y: 0, width: 1 / viewports.length, height: 1 },
        ]),
      ),
    }),
  );
  const size = options.size ?? { width: 800, height: 600 };
  await engine.use(ScreenPlugin({ sizeProvider: StaticSizeProvider(size) }));
  const frames: Frame[] = [];
  await engine.use(rigPlugin(path, options, frames));
  await engine.startExternal();
  return {
    engine,
    frames,
    async run(count, hz) {
      for (let i = 0; i < count; i += 1) await engine.advance(1 / hz);
    },
    last(viewportId = "main") {
      const view = frames.at(-1)?.views[viewportId];
      if (view === undefined) throw new Error(`the last render wrote no view for ${viewportId}`);
      return view;
    },
  };
}

/** Two steps, then half a step: the last render is the blend at alpha 0.5 of `from` and `to`. */
export async function halfWay(from: Step, to: Step, options: RigOptions = {}): Promise<Rig> {
  const rig = await makeRig((step) => (step === 0 ? from : to), options);
  await rig.run(2, 60);
  await rig.run(1, 120);
  return rig;
}
