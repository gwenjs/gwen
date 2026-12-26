/**
 * @file Test support for the camera zoom tests.
 *
 * Real engine, real `RenderHostPlugin` and `ScreenPlugin`, real `advance`, a view of 800 x 600.
 * A test plugin writes the camera of each step through the public `cameraManager` service and
 * reads each render back: both matrices of `writeCameraViews`, and the tuple of `readCameraPose`.
 */
import { createEngine } from "@gwenjs/core/node";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPlugin, GwenPluginEngine } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import * as rendererCore from "../../src/index.js";
import { ScreenPlugin } from "../../src/screen-plugin.js";
import { StaticSizeProvider } from "../../src/screen-size-providers.js";
import type { RenderView } from "../../src/types.js";
import { poseOf, stateOf, type Step } from "./camera-rig.js";

export const WIDTH = 800;
export const HEIGHT = 600;

/** What one `engine:render` drew. */
export interface ZoomFrame {
  /** Fixed steps run before this render. */
  readonly steps: number;
  /** A copy of what `readCameraPose` gave. `undefined`: the export is missing. */
  readonly pose: readonly number[] | undefined;
  /** The view matrix of `writeCameraViews`, column-major. */
  readonly view: Float32Array;
  /** The projection matrix of `writeCameraViews`, column-major. */
  readonly projection: Float32Array;
}

export interface ZoomRig {
  readonly engine: GwenEngine;
  readonly frames: ZoomFrame[];
  /** Advance `count` displays of `1 / hz` seconds. */
  run(count: number, hz: number): Promise<void>;
  /** What the last render drew. */
  last(): ZoomFrame;
}

export interface ZoomRigOptions {
  readonly physicsHz?: number;
  /** Emits `camera:switch` in the step of this index. */
  readonly switchAt?: number;
}

/** The camera of each fixed step. `undefined`: no camera is pushed in that step. */
export type ZoomPath = (step: number) => Step | undefined;

const engines: GwenEngine[] = [];

/** Stop every engine the zoom rigs started. */
export async function disposeZoomRigs(): Promise<void> {
  for (const engine of engines.splice(0)) await engine.stop();
}

/** Where the world point `x`, `y` lands on the screen, in CSS pixels, through both matrices. */
export function screenOf({ view, projection }: ZoomFrame, x: number, y: number): [number, number] {
  const at = (m: Float32Array, i: number): number => m[i] ?? Number.NaN;
  const viewed = [0, 1, 2].map(
    (row) => at(view, row) * x + at(view, 4 + row) * y + at(view, 12 + row),
  );
  const clip = (row: number): number =>
    viewed.reduce((sum, value, column) => sum + at(projection, column * 4 + row) * value, 0) +
    at(projection, 12 + row);
  return [((clip(0) + 1) / 2) * WIDTH, ((1 - clip(1)) / 2) * HEIGHT];
}

/** The width of the view of an orthographic frame, in world units. */
export function widthOf(frame: ZoomFrame): number {
  return 2 / (frame.projection[0] ?? 0);
}

/** `pose` rounded to 4 decimals. */
export function rounded(pose: readonly number[] | undefined): number[] | undefined {
  return pose?.map((value) => Math.round(value * 10_000) / 10_000 + 0);
}

function rigPlugin(path: ZoomPath, options: ZoomRigOptions, frames: ZoomFrame[]): GwenPlugin {
  return definePlugin({ provides: [] }, () => ({
    name: "test:camera-zoom-rig",
    requires: { services: ["cameraManager", "screenService"] },
    setup(engine: GwenPluginEngine) {
      const cameras = engine.inject("cameraManager");
      let steps = 0;
      engine.hooks.hook("engine:tick", () => {
        cameras.clearFrame();
        const step = path(steps);
        if (step !== undefined) cameras.set("main", stateOf(step));
        if (options.switchAt === steps) {
          void engine.hooks.callHook("camera:switch", {
            viewportId: "main",
            from: engine.createEntity(),
            to: engine.createEntity(),
          });
        }
        steps += 1;
      });
      engine.hooks.hook("engine:render", () => {
        const slot: RenderView = {
          viewportId: "",
          eye: "none",
          viewMatrix: new Float32Array(16),
          projectionMatrix: new Float32Array(16),
          pixelRect: { x: 0, y: 0, width: 0, height: 0 },
        };
        const camera = cameras.get("main");
        if (rendererCore.writeCameraViews(engine, [slot]) === 0 || camera === undefined) return;
        frames.push({
          steps,
          pose: poseOf(engine, camera),
          view: slot.viewMatrix,
          projection: slot.projectionMatrix,
        });
      });
    },
  }))();
}

export async function makeZoomRig(path: ZoomPath, options: ZoomRigOptions = {}): Promise<ZoomRig> {
  const engine = await createEngine({ maxEntities: 32, physicsHz: options.physicsHz ?? 60 });
  engines.push(engine);
  await engine.use(rendererCore.RenderHostPlugin());
  await engine.use(
    ScreenPlugin({ sizeProvider: StaticSizeProvider({ width: WIDTH, height: HEIGHT }) }),
  );
  const frames: ZoomFrame[] = [];
  await engine.use(rigPlugin(path, options, frames));
  await engine.startExternal();
  return {
    engine,
    frames,
    async run(count, hz) {
      for (let i = 0; i < count; i += 1) await engine.advance(1 / hz);
    },
    last() {
      const frame = frames.at(-1);
      if (frame === undefined) throw new Error("no render wrote a view");
      return frame;
    },
  };
}

/** Two steps, then half a step: the last render is the blend at alpha 0.5 of `from` and `to`. */
export async function zoomHalfWay(
  from: Step,
  to: Step,
  options: ZoomRigOptions = {},
): Promise<ZoomRig> {
  const rig = await makeZoomRig((step) => (step === 0 ? from : to), options);
  await rig.run(2, 60);
  await rig.run(1, 120);
  return rig;
}
