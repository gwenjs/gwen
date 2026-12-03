// packages/camera-core/tests/camera-shake.test.ts
/**
 * @file The one camera shake: pixels on an orthographic camera, radians on a perspective one,
 * `addCameraShake` and `clearCameraShake`, and the two errors they throw.
 *
 * Real engine, real `CameraSystem`, real `advance`. The state read is what the renderer reads:
 * `cameraManager.get(viewport).worldTransform`, and the matrix `writeCameraViews` writes. The new
 * verbs are reached by name through `verb(...)`: it asserts the export is a function, then calls
 * it with `Reflect.apply`, so a missing export fails an assertion. The error classes are read by
 * `code` and `message`, never imported.
 *
 * Not typechecked: `packages/camera-core/tsconfig.json` includes `src` only. Nothing here
 * compiles only because of that.
 */

import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "@gwenjs/core";
import { defineActor, useActor } from "@gwenjs/core/actor";
import { useQuery } from "@gwenjs/core/system";
import { quatFromEuler, quatRotateVec3, type Vec3 } from "@gwenjs/math";
import { GwenError, type EntityId } from "@gwenjs/schema";
import {
  RenderHostPlugin,
  ScreenPlugin,
  writeCameraViews,
  type RenderView,
} from "@gwenjs/renderer-core";
import { Camera, CameraShake } from "../src/components.js";
import { CameraSystem } from "../src/camera-system.js";
import { PerspectiveCameraPrefab } from "../src/camera-prefabs.js";
import { setCameraViewport } from "../src/engine-verbs.js";
import { useCamera } from "../src/use-camera.js";
import * as root from "../src/index.js";

// ── Harness ────────────────────────────────────────────────────────────────────

const openEngines: GwenEngine[] = [];

afterEach(async () => {
  while (openEngines.length > 0) await openEngines.pop()?.stop();
});

const DT = 1 / 60;
const SEE_SHAKE = "See https://gwenjs.github.io/gwen/api/errors#camera-invalid-shake-options";
const SEE_NOT_A_CAMERA = "See https://gwenjs.github.io/gwen/api/errors#camera-not-a-camera";

async function makeEngine(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 100 });
  openEngines.push(engine);
  await engine.use(RenderHostPlugin());
  await engine.use(ScreenPlugin());
  const viewports = engine.inject("viewportManager");
  viewports.set("main", { x: 0, y: 0, width: 1, height: 1 });
  viewports.set("hud", { x: 0, y: 0, width: 1, height: 1 });
  await engine.use(CameraSystem());
  return engine;
}

interface CameraSpec {
  readonly projectionType?: 0 | 1;
  readonly zoom?: number;
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  readonly rotX?: number;
  readonly rotY?: number;
  readonly rotZ?: number;
  readonly viewport?: string;
}

/** A camera made as a plugin makes one: entity, `Camera`, viewport binding. No `CameraShake`. */
function addCamera(engine: GwenEngine, spec: CameraSpec = {}): EntityId {
  const perspective = spec.projectionType === 1;
  const id = engine.createEntity();
  engine.addComponent(id, Camera, {
    active: 1,
    priority: 0,
    projectionType: spec.projectionType ?? 0,
    zoom: spec.zoom ?? (perspective ? 0 : 1),
    fov: perspective ? Math.PI / 3 : 0,
    near: 0.1,
    far: 1000,
    x: spec.x ?? 0,
    y: spec.y ?? 0,
    z: spec.z ?? 0,
    rotX: spec.rotX ?? 0,
    rotY: spec.rotY ?? 0,
    rotZ: spec.rotZ ?? 0,
  });
  setCameraViewport(engine, id, spec.viewport ?? "main");
  return id;
}

/** The orthographic camera of a game that sets its shake by hand, with no angle field. */
function addHandShake(
  engine: GwenEngine,
  id: EntityId,
  fields: { maxX: number; maxY: number },
): void {
  engine.addComponent(id, CameraShake, { trauma: 1, decay: 0, ...fields });
}

/** A new verb of the package root. The guard fails an assertion while the export is absent. */
function verb(name: string): (...args: unknown[]) => unknown {
  const fn: unknown = Reflect.get(root, name);
  expect(typeof fn, `${name} is exported as a function`).toBe("function");
  if (typeof fn !== "function") throw new Error(`${name} is not a function`);
  return (...args) => Reflect.apply(fn, undefined, args);
}

function addShake(engine: GwenEngine, id: EntityId, intensity: number, opts?: unknown): void {
  verb("addCameraShake")(engine, id, intensity, opts);
}

function clearShake(engine: GwenEngine, id: EntityId): void {
  verb("clearCameraShake")(engine, id);
}

function thrownBy(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

interface Pose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
}

/** What the renderer reads for `viewport`, after the last `advance`. */
function poseOf(engine: GwenEngine, viewport = "main"): Pose {
  const state = engine.inject("cameraManager").get(viewport);
  expect(state, `a camera is pushed for ${viewport}`).toBeDefined();
  if (state === undefined) throw new Error(`no camera for ${viewport}`);
  const { position, rotation } = state.worldTransform;
  return {
    x: position.x,
    y: position.y,
    z: position.z,
    rx: rotation.x,
    ry: rotation.y,
    rz: rotation.z,
  };
}

/** Advance `count` frames and return the pose pushed after each one. */
async function frames(engine: GwenEngine, count: number, viewport = "main"): Promise<Pose[]> {
  const poses: Pose[] = [];
  for (let i = 0; i < count; i += 1) {
    await engine.advance(DT);
    poses.push(poseOf(engine, viewport));
  }
  return poses;
}

/** Largest absolute value. `0` for an empty list. */
function peak(values: readonly number[]): number {
  let largest = 0;
  for (const value of values) largest = Math.max(largest, Math.abs(value));
  return largest;
}

function shakeOf(engine: GwenEngine, id: EntityId) {
  return engine.getComponent(id, CameraShake);
}

function messageOf(thrown: unknown): string {
  expect(thrown).toBeInstanceOf(GwenError);
  if (!(thrown instanceof GwenError)) throw new Error("expected a GwenError");
  return thrown.message;
}

function codeOf(thrown: unknown): string {
  expect(thrown).toBeInstanceOf(GwenError);
  if (!(thrown instanceof GwenError)) throw new Error("expected a GwenError");
  return thrown.code;
}

/** The camera looks down -Z at rotation 0, Euler order YXZ (`write-camera-views.ts`). */
function viewDirection(rx: number, ry: number, rz: number): Vec3 {
  return quatRotateVec3(quatFromEuler(rx, ry, rz), { x: 0, y: 0, z: -1 });
}

function upDirection(rx: number, ry: number, rz: number): Vec3 {
  return quatRotateVec3(quatFromEuler(rx, ry, rz), { x: 0, y: 1, z: 0 });
}

/** Angle in radians between two unit vectors, stable for tiny angles. */
function angleBetween(a: Vec3, b: Vec3): number {
  const cx = a.y * b.z - a.z * b.y;
  const cy = a.z * b.x - a.x * b.z;
  const cz = a.x * b.y - a.y * b.x;
  return Math.atan2(Math.hypot(cx, cy, cz), a.x * b.x + a.y * b.y + a.z * b.z);
}

function slot(): RenderView {
  return {
    viewportId: "",
    eye: "none",
    viewMatrix: new Float32Array(16),
    projectionMatrix: new Float32Array(16),
    pixelRect: { x: 0, y: 0, width: 0, height: 0 },
  };
}

const IDENTITY_ROTATION_CELLS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [2, 0],
  [4, 0],
  [5, 1],
  [6, 0],
  [8, 0],
  [9, 0],
  [10, 1],
];

// ── Orthographic ───────────────────────────────────────────────────────────────

describe("orthographic shake", () => {
  it("an orthographic shake at trauma 1 moves the rendered camera by more than 5 px and at most 20 px over 30 frames", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    addShake(engine, camera, 1, { decay: 0.0001 });
    const poses = await frames(engine, 30);

    expect(peak(poses.map((p) => p.x))).toBeGreaterThan(5);
    expect(peak(poses.map((p) => p.x))).toBeLessThanOrEqual(20);
    expect(peak(poses.map((p) => p.y))).toBeGreaterThan(5);
    expect(peak(poses.map((p) => p.y))).toBeLessThanOrEqual(20);
    expect(peak(poses.map((p) => p.rz))).toBe(0);
  });

  it("an orthographic shake offset is in screen pixels: the world offset at zoom 2 is half the offset at zoom 1", async () => {
    const engine = await makeEngine();
    const one = addCamera(engine, { zoom: 1, viewport: "main" });
    const two = addCamera(engine, { zoom: 2, viewport: "hud" });
    addHandShake(engine, one, { maxX: 20, maxY: 20 });
    addHandShake(engine, two, { maxX: 20, maxY: 20 });

    const first: Pose[] = [];
    const second: Pose[] = [];
    for (let i = 0; i < 10; i += 1) {
      await engine.advance(DT);
      first.push(poseOf(engine, "main"));
      second.push(poseOf(engine, "hud"));
    }

    expect(peak(first.map((p) => p.x))).toBeGreaterThan(1);
    for (let i = 0; i < first.length; i += 1) {
      expect(second[i]?.x).toBeCloseTo((first[i]?.x ?? Number.NaN) / 2, 4);
      expect(second[i]?.y).toBeCloseTo((first[i]?.y ?? Number.NaN) / 2, 4);
    }

    engine.addComponent(two, Camera, { zoom: 0 });
    await engine.advance(DT);
    const flat = poseOf(engine, "hud");
    for (const value of [flat.x, flat.y, flat.z, flat.rx, flat.ry, flat.rz]) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it("an orthographic shake follows the camera roll: at roll PI/2 the x amplitude moves the camera along world y", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine, { rotZ: Math.PI / 2 });
    addHandShake(engine, camera, { maxX: 20, maxY: 0 });
    const poses = await frames(engine, 30);

    expect(peak(poses.map((p) => p.x))).toBeLessThan(0.0001);
    expect(peak(poses.map((p) => p.y))).toBeGreaterThan(1);
  });

  it("an orthographic shake with maxAngle rolls the rendered camera and never pitches or yaws it", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    addShake(engine, camera, 1, { decay: 0.0001, maxAngle: 0.2 });
    const poses = await frames(engine, 30);

    expect(peak(poses.map((p) => p.rz))).toBeGreaterThan(0.02);
    expect(peak(poses.map((p) => p.rz))).toBeLessThanOrEqual(0.2 + 1e-6);
    expect(peak(poses.map((p) => p.rx))).toBe(0);
    expect(peak(poses.map((p) => p.ry))).toBe(0);
  });
});

// ── Perspective ────────────────────────────────────────────────────────────────

interface PerspectiveRig {
  readonly engine: GwenEngine;
  readonly id: EntityId;
  readonly shake: (intensity: number) => void;
}

/** A perspective camera made as a game makes it: an actor on the prefab, shaken by `useCamera`. */
async function perspectiveActor(): Promise<PerspectiveRig> {
  const engine = await makeEngine();
  const Actor = defineActor(PerspectiveCameraPrefab, () =>
    useCamera({ projection: "perspective", viewport: "main" }),
  );
  await engine.use(Actor._plugin);
  const actor = engine.run(() => useActor(Actor));
  const id = actor.spawn();
  return {
    engine,
    id,
    shake: (intensity) => {
      actor.get()?.shake(intensity);
    },
  };
}

describe("perspective shake", () => {
  it("a perspective shake rotates the rendered camera and leaves its position unchanged", async () => {
    const rig = await perspectiveActor();
    rig.shake(1);
    const poses = await frames(rig.engine, 30);
    const angles = poses.flatMap((p) => [p.rx, p.ry, p.rz]);

    expect(peak(angles)).toBeGreaterThan(0.005);
    expect(peak(angles)).toBeLessThanOrEqual(0.03 + 1e-6);
    expect(peak(poses.map((p) => p.x))).toBe(0);
    expect(peak(poses.map((p) => p.y))).toBe(0);
    expect(peak(poses.map((p) => p.z))).toBe(0);
  });

  it("a perspective shake turns the view matrix the renderer writes", async () => {
    const rig = await perspectiveActor();
    rig.shake(1);
    const out = [slot(), slot()];
    let turned = 0;
    let moved = 0;
    for (let i = 0; i < 10; i += 1) {
      await rig.engine.advance(DT);
      expect(writeCameraViews(rig.engine, out)).toBe(1);
      const matrix = out[0]?.viewMatrix ?? new Float32Array(16);
      for (const [cell, rest] of IDENTITY_ROTATION_CELLS) {
        turned = Math.max(turned, Math.abs((matrix[cell] ?? Number.NaN) - rest));
      }
      moved = Math.max(moved, Math.abs(matrix[12] ?? Number.NaN));
    }

    expect(turned).toBeGreaterThan(0.005);
    expect(moved).toBeLessThan(1e-6);
  });

  it("a perspective maxOffset shake moves along the camera right axis, not world X", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine, { projectionType: 1, rotY: Math.PI / 2 });
    addHandShake(engine, camera, { maxX: 2, maxY: 0 });
    const poses = await frames(engine, 30);

    expect(peak(poses.map((p) => p.x))).toBeLessThan(0.0001);
    expect(peak(poses.map((p) => p.z))).toBeGreaterThan(0.1);
  });

  it("a perspective shake with maxAngle 0.2 turns pitch, yaw and roll", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine, { projectionType: 1 });
    addShake(engine, camera, 1, { decay: 0.0001, maxAngle: 0.2 });
    const poses = await frames(engine, 30);

    for (const axis of ["rx", "ry", "rz"] as const) {
      expect(peak(poses.map((p) => p[axis]))).toBeGreaterThan(0.03);
      expect(peak(poses.map((p) => p[axis]))).toBeLessThanOrEqual(0.2 + 1e-6);
    }
  });

  it("a perspective shake with maxAngle { roll: 0.1 } rolls the camera and leaves pitch and yaw at rest", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine, { projectionType: 1 });
    addShake(engine, camera, 1, { decay: 0.0001, maxAngle: { roll: 0.1 } });
    const poses = await frames(engine, 30);

    expect(peak(poses.map((p) => p.rz))).toBeGreaterThan(0.01);
    expect(peak(poses.map((p) => p.rz))).toBeLessThanOrEqual(0.1 + 1e-6);
    expect(peak(poses.map((p) => p.rx))).toBe(0);
    expect(peak(poses.map((p) => p.ry))).toBe(0);
  });

  it("a bare addCameraShake on a perspective camera stores the perspective defaults", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine, { projectionType: 1 });
    addShake(engine, camera, 1);
    const stored = shakeOf(engine, camera);

    expect(stored?.maxX).toBe(0);
    expect(stored?.maxY).toBe(0);
    expect(stored?.maxPitch).toBeCloseTo(0.03, 5);
    expect(stored?.maxYaw).toBeCloseTo(0.03, 5);
    expect(stored?.maxRoll).toBeCloseTo(0.03, 5);
  });

  it("Camera x/y/z and rotX/Y/Z stay unchanged while a shake runs", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine, { projectionType: 1, z: 3, rotX: 0.1, rotY: 0.2, rotZ: 0.3 });
    addShake(engine, camera, 1, { decay: 0.0001, maxOffset: 5, maxAngle: 0.2 });
    const poses = await frames(engine, 10);
    const stored = engine.getComponent(camera, Camera);

    expect(peak(poses.map((p) => p.x))).toBeGreaterThan(0);
    expect(stored?.x).toBe(0);
    expect(stored?.y).toBe(0);
    expect(stored?.z).toBeCloseTo(3, 6);
    expect(stored?.rotX).toBeCloseTo(0.1, 6);
    expect(stored?.rotY).toBeCloseTo(0.2, 6);
    expect(stored?.rotZ).toBeCloseTo(0.3, 6);
  });
});

// ── Rotation composition ───────────────────────────────────────────────────────

/** Peak angle of the view direction away from the base one, and the poses it was read from. */
async function viewDeviation(
  base: { rotX: number; rotY: number; rotZ: number },
  maxAngle: number | { pitch?: number; yaw?: number; roll?: number },
): Promise<{ peakDeviation: number; poses: Pose[]; baseUp: Vec3 }> {
  const engine = await makeEngine();
  const camera = addCamera(engine, { projectionType: 1, ...base });
  const stored = engine.getComponent(camera, Camera);
  const rx = stored?.rotX ?? Number.NaN;
  const ry = stored?.rotY ?? Number.NaN;
  const rz = stored?.rotZ ?? Number.NaN;
  addShake(engine, camera, 1, { decay: 0.0001, maxAngle });
  const poses = await frames(engine, 30);
  const baseDirection = viewDirection(rx, ry, rz);
  let peakDeviation = 0;
  for (const p of poses) {
    peakDeviation = Math.max(
      peakDeviation,
      angleBetween(viewDirection(p.rx, p.ry, p.rz), baseDirection),
    );
  }
  return { peakDeviation, poses, baseUp: upDirection(rx, ry, rz) };
}

describe("shake rotation composes with the camera rotation", () => {
  it.each([
    { name: "pure yaw", maxAngle: { yaw: 0.2 } },
    { name: "pure pitch", maxAngle: { pitch: 0.2 } },
  ])(
    "at base rotation 0 a $name shake moves the view direction by at most maxAngle and by more than half of it",
    async ({ maxAngle }) => {
      const { peakDeviation } = await viewDeviation({ rotX: 0, rotY: 0, rotZ: 0 }, maxAngle);

      expect(peakDeviation).toBeLessThanOrEqual(0.2 + 1e-6);
      expect(peakDeviation).toBeGreaterThan(0.1);
    },
  );

  it.each([
    { base: 1.4, name: "pure yaw", maxAngle: { yaw: 0.2 } },
    { base: 1.4, name: "pure pitch", maxAngle: { pitch: 0.2 } },
    { base: -1.4, name: "pure yaw", maxAngle: { yaw: 0.2 } },
    { base: -1.4, name: "pure pitch", maxAngle: { pitch: 0.2 } },
  ])(
    "at base pitch $base a $name shake moves the view direction by at most maxAngle and by more than half of it",
    async ({ base, maxAngle }) => {
      const { peakDeviation } = await viewDeviation({ rotX: base, rotY: 0, rotZ: 0 }, maxAngle);

      expect(peakDeviation).toBeLessThanOrEqual(0.2 + 1e-6);
      expect(peakDeviation).toBeGreaterThan(0.1);
    },
  );

  it("a number maxAngle of 0.2 moves the view direction by at most sqrt(2) times maxAngle and rolls by at most maxAngle", async () => {
    const { peakDeviation, poses } = await viewDeviation({ rotX: 0, rotY: 0, rotZ: 0 }, 0.2);

    expect(peakDeviation).toBeLessThanOrEqual(Math.SQRT2 * 0.2 + 1e-6);
    expect(peakDeviation).toBeGreaterThan(0.1);
    expect(peak(poses.map((p) => p.rz))).toBeLessThanOrEqual(0.2 + 1e-6);
    expect(peak(poses.map((p) => p.rz))).toBeGreaterThan(0.05);
  });

  it.each([
    { name: "yaw", maxAngle: { yaw: 0.2 } },
    { name: "pitch", maxAngle: { pitch: 0.2 } },
  ])(
    "on a base camera turned on all three axes a pure $name shake moves the view direction by at most maxAngle and by more than half of it",
    async ({ maxAngle }) => {
      const { peakDeviation } = await viewDeviation({ rotX: 0.4, rotY: 1.1, rotZ: -0.7 }, maxAngle);

      expect(peakDeviation).toBeLessThanOrEqual(0.2 + 1e-6);
      expect(peakDeviation).toBeGreaterThan(0.1);
    },
  );

  it.each([
    { name: "turned on all three axes", base: { rotX: 0.4, rotY: 1.1, rotZ: -0.7 } },
    { name: "pitched near vertical", base: { rotX: 1.4, rotY: 0, rotZ: 0 } },
  ])(
    "a pure roll shake never moves the view direction on a base camera $name, and it turns the camera about it",
    async ({ base }) => {
      const { peakDeviation, poses, baseUp } = await viewDeviation(base, { roll: 0.2 });
      let upTurn = 0;
      for (const p of poses) {
        upTurn = Math.max(upTurn, angleBetween(upDirection(p.rx, p.ry, p.rz), baseUp));
      }

      expect(upTurn).toBeGreaterThan(0.1);
      expect(peakDeviation).toBeLessThanOrEqual(1e-6);
    },
  );
});

// ── Verbs ──────────────────────────────────────────────────────────────────────

describe("addCameraShake and clearCameraShake", () => {
  it("addCameraShake adds trauma and clamps it at 1", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);

    addShake(engine, camera, 0.4);
    expect(shakeOf(engine, camera)?.trauma).toBeCloseTo(0.4, 5);
    addShake(engine, camera, 0.4);
    expect(shakeOf(engine, camera)?.trauma).toBeCloseTo(0.8, 5);
    addShake(engine, camera, 0.4);
    expect(shakeOf(engine, camera)?.trauma).toBe(1);
    addShake(engine, camera, 2);
    expect(shakeOf(engine, camera)?.trauma).toBe(1);
  });

  it("addCameraShake with intensity 0 adds nothing and still stores the options", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    addShake(engine, camera, 0, { decay: 3 });
    const shake = shakeOf(engine, camera);

    expect(shake?.trauma).toBe(0);
    expect(shake?.decay).toBeCloseTo(3, 5);
  });

  it("a shake of 0.5 with decay 4 is over after 0.125 s", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    addShake(engine, camera, 0.5, { decay: 4 });

    await engine.advance(0.0625);
    expect(shakeOf(engine, camera)?.trauma).toBeCloseTo(0.25, 5);
    await engine.advance(0.0625);
    expect(shakeOf(engine, camera)?.trauma).toBe(0);
    await engine.advance(0.0625);
    const rest = poseOf(engine);
    expect(rest.x).toBe(0);
    expect(rest.y).toBe(0);
  });

  it("a second addCameraShake without options keeps the options of the first", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    addShake(engine, camera, 0.5, { decay: 0.0001, maxOffset: { x: 40, y: 0 } });
    addShake(engine, camera, 0.5);
    const poses = await frames(engine, 30);

    expect(peak(poses.map((p) => p.x))).toBeGreaterThan(20);
    expect(peak(poses.map((p) => p.x))).toBeLessThanOrEqual(40);
    expect(peak(poses.map((p) => p.y))).toBe(0);
  });

  it("addCameraShake during a running shake adds to the trauma that is left", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    addShake(engine, camera, 0.5);
    await engine.advance(0.0625);
    addShake(engine, camera, 0.3);

    expect(shakeOf(engine, camera)?.trauma).toBeCloseTo(0.7375, 5);
  });

  it("two addCameraShake calls in one open chunk loop on a camera with no CameraShake: the second replaces the first", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    const query = engine.run(() => useQuery([Camera]));
    for (const chunk of query) {
      expect(chunk.count).toBe(1);
      addShake(engine, camera, 0.3, { decay: 0.0001, maxOffset: { x: 40, y: 0 } });
      addShake(engine, camera, 0.4);
    }
    const stored = shakeOf(engine, camera);

    expect(stored?.trauma).toBeCloseTo(0.4, 5);
    expect(stored?.decay).toBeCloseTo(1, 5);
    expect(stored?.maxX).toBeCloseTo(20, 5);
  });

  it("a number maxOffset sets both axes", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    addShake(engine, camera, 1, { decay: 0.0001, maxOffset: 30 });
    const poses = await frames(engine, 30);

    expect(peak(poses.map((p) => p.x))).toBeGreaterThan(20);
    expect(peak(poses.map((p) => p.x))).toBeLessThanOrEqual(30);
    expect(peak(poses.map((p) => p.y))).toBeGreaterThan(20);
    expect(peak(poses.map((p) => p.y))).toBeLessThanOrEqual(30);
  });

  it("clearCameraShake removes the offset on the next frame", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    addShake(engine, camera, 1, { decay: 0.0001 });
    const shaken = await frames(engine, 5);
    expect(peak(shaken.map((p) => p.x))).toBeGreaterThan(1);

    clearShake(engine, camera);
    await engine.advance(DT);
    const rest = poseOf(engine);

    expect(rest.x).toBe(0);
    expect(rest.y).toBe(0);
  });

  it("clearCameraShake on a camera that never shook does nothing and does not throw", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    const clear = verb("clearCameraShake");

    expect(thrownBy(() => clear(engine, camera))).toBeUndefined();
    await engine.advance(DT);
    expect(poseOf(engine).x).toBe(0);
    expect(shakeOf(engine, camera)).toBeUndefined();
  });

  it("a shake on one engine does not move the camera of a second engine", async () => {
    const first = await makeEngine();
    const second = await makeEngine();
    const a = addCamera(first);
    const b = addCamera(second);
    expect(b).toBe(a);

    addShake(first, a, 1, { decay: 0.0001 });
    const shaken = await frames(first, 30);
    const still = await frames(second, 30);

    expect(peak(shaken.map((p) => p.x))).toBeGreaterThan(1);
    expect(peak(still.map((p) => p.x))).toBe(0);
    expect(peak(still.map((p) => p.y))).toBe(0);
    expect(shakeOf(second, b)).toBeUndefined();
  });
});

// ── Not a camera ───────────────────────────────────────────────────────────────

describe.each(["addCameraShake", "clearCameraShake"])(
  "%s on an id that is not a live camera",
  (name) => {
    function call(engine: GwenEngine, id: EntityId): void {
      if (name === "addCameraShake") addShake(engine, id, 0.5);
      else clearShake(engine, id);
    }

    function expectedMessage(id: EntityId): string {
      const first = `[GWEN] ${name}: entity ${String(id)} is not a live camera (it is destroyed or has no Camera component).`;
      return __GWEN_DEV__
        ? `${first}\nFix: add the Camera component to the entity, or pass the id of a live camera.\n${SEE_NOT_A_CAMERA} (CAMERA:NOT_A_CAMERA)`
        : `${first}\n${SEE_NOT_A_CAMERA} (CAMERA:NOT_A_CAMERA)`;
    }

    it("throws CAMERA:NOT_A_CAMERA for a destroyed camera and writes nothing", async () => {
      const engine = await makeEngine();
      const camera = addCamera(engine);
      engine.destroyEntity(camera);
      verb(name);
      const thrown = thrownBy(() => call(engine, camera));

      expect(codeOf(thrown)).toBe("CAMERA:NOT_A_CAMERA");
      expect(messageOf(thrown)).toBe(expectedMessage(camera));
      expect(shakeOf(engine, camera)).toBeUndefined();
    });

    it("throws CAMERA:NOT_A_CAMERA for a live entity with no Camera component and writes nothing", async () => {
      const engine = await makeEngine();
      const plain = engine.createEntity();
      verb(name);
      const thrown = thrownBy(() => call(engine, plain));

      expect(codeOf(thrown)).toBe("CAMERA:NOT_A_CAMERA");
      expect(messageOf(thrown)).toBe(expectedMessage(plain));
      expect(shakeOf(engine, plain)).toBeUndefined();
    });
  },
);

describe("a live camera id", () => {
  it("addCameraShake on a live camera does not throw and stores the trauma", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    const add = verb("addCameraShake");

    expect(thrownBy(() => add(engine, camera, 0.5))).toBeUndefined();
    expect(shakeOf(engine, camera)?.trauma).toBeCloseTo(0.5, 5);
  });

  it("clearCameraShake on a live camera does not throw and zeroes the trauma", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine);
    addShake(engine, camera, 0.5);
    const clear = verb("clearCameraShake");

    expect(thrownBy(() => clear(engine, camera))).toBeUndefined();
    expect(shakeOf(engine, camera)?.trauma).toBe(0);
  });

  it("invalid options on an id that is not a camera throw CAMERA:INVALID_SHAKE_OPTIONS before CAMERA:NOT_A_CAMERA", async () => {
    const engine = await makeEngine();
    const dead = addCamera(engine);
    engine.destroyEntity(dead);
    const plain = engine.createEntity();
    const add = verb("addCameraShake");

    expect(codeOf(thrownBy(() => add(engine, dead, 0.5, { maxAngle: 10 })))).toBe(
      "CAMERA:INVALID_SHAKE_OPTIONS",
    );
    expect(codeOf(thrownBy(() => add(engine, plain, Number.NaN)))).toBe(
      "CAMERA:INVALID_SHAKE_OPTIONS",
    );
  });
});

// ── Validation ─────────────────────────────────────────────────────────────────

const ANGLE_RULE = "a finite number from 0 to PI (3.141592653589793)";
const OFFSET_RULE = "a finite number of 0 or more";

interface Rejection {
  readonly name: string;
  readonly intensity: number;
  readonly opts?: unknown;
  readonly field: string;
  readonly rule: string;
  readonly received: number;
}

const REJECTIONS: readonly Rejection[] = [
  {
    name: "intensity NaN",
    intensity: Number.NaN,
    field: "intensity",
    rule: OFFSET_RULE,
    received: Number.NaN,
  },
  {
    name: "intensity Infinity",
    intensity: Infinity,
    field: "intensity",
    rule: OFFSET_RULE,
    received: Infinity,
  },
  {
    name: "negative intensity",
    intensity: -0.1,
    field: "intensity",
    rule: OFFSET_RULE,
    received: -0.1,
  },
  {
    name: "decay 0",
    intensity: 0.5,
    opts: { decay: 0 },
    field: "decay",
    rule: "a finite number above 0",
    received: 0,
  },
  {
    name: "negative decay",
    intensity: 0.5,
    opts: { decay: -1 },
    field: "decay",
    rule: "a finite number above 0",
    received: -1,
  },
  {
    name: "decay NaN",
    intensity: 0.5,
    opts: { decay: Number.NaN },
    field: "decay",
    rule: "a finite number above 0",
    received: Number.NaN,
  },
  {
    name: "negative number maxOffset",
    intensity: 0.5,
    opts: { maxOffset: -1 },
    field: "maxOffset",
    rule: OFFSET_RULE,
    received: -1,
  },
  {
    name: "negative maxOffset.x",
    intensity: 0.5,
    opts: { maxOffset: { x: -1, y: 5 } },
    field: "maxOffset.x",
    rule: OFFSET_RULE,
    received: -1,
  },
  {
    name: "NaN maxOffset.y",
    intensity: 0.5,
    opts: { maxOffset: { x: 5, y: Number.NaN } },
    field: "maxOffset.y",
    rule: OFFSET_RULE,
    received: Number.NaN,
  },
  {
    name: "maxAngle 10 (degrees)",
    intensity: 0.5,
    opts: { maxAngle: 10 },
    field: "maxAngle",
    rule: ANGLE_RULE,
    received: 10,
  },
  {
    name: "maxAngle just above PI",
    intensity: 0.5,
    opts: { maxAngle: Math.PI + 1e-9 },
    field: "maxAngle",
    rule: ANGLE_RULE,
    received: Math.PI + 1e-9,
  },
  {
    name: "maxAngle NaN",
    intensity: 0.5,
    opts: { maxAngle: Number.NaN },
    field: "maxAngle",
    rule: ANGLE_RULE,
    received: Number.NaN,
  },
  {
    name: "negative maxAngle",
    intensity: 0.5,
    opts: { maxAngle: -0.1 },
    field: "maxAngle",
    rule: ANGLE_RULE,
    received: -0.1,
  },
  {
    name: "maxAngle.roll above PI",
    intensity: 0.5,
    opts: { maxAngle: { roll: 4 } },
    field: "maxAngle.roll",
    rule: ANGLE_RULE,
    received: 4,
  },
  {
    name: "negative maxAngle.pitch",
    intensity: 0.5,
    opts: { maxAngle: { pitch: -0.5 } },
    field: "maxAngle.pitch",
    rule: ANGLE_RULE,
    received: -0.5,
  },
];

describe("addCameraShake validation", () => {
  it.each(REJECTIONS)(
    "addCameraShake rejects $name with CAMERA:INVALID_SHAKE_OPTIONS and stores nothing",
    async ({ intensity, opts, field, rule, received }) => {
      const engine = await makeEngine();
      const camera = addCamera(engine, { projectionType: 1 });
      const add = verb("addCameraShake");
      const thrown = thrownBy(() => add(engine, camera, intensity, opts));

      expect(codeOf(thrown)).toBe("CAMERA:INVALID_SHAKE_OPTIONS");
      const first = `[GWEN] shake: "${field}" must be ${rule}. Received ${String(received)}.`;
      const hint = field.startsWith("maxAngle") ? "\nFix: maxAngle is in radians." : "";
      expect(messageOf(thrown)).toBe(
        __GWEN_DEV__
          ? `${first}${hint}\n${SEE_SHAKE} (CAMERA:INVALID_SHAKE_OPTIONS)`
          : `${first}\n${SEE_SHAKE} (CAMERA:INVALID_SHAKE_OPTIONS)`,
      );
      expect(shakeOf(engine, camera)).toBeUndefined();
    },
  );

  it("addCameraShake accepts the edges: maxAngle PI and 0, maxOffset 0, intensity 1", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine, { projectionType: 1 });
    addShake(engine, camera, 1, { maxAngle: Math.PI, maxOffset: 0 });
    const edge = shakeOf(engine, camera);

    expect(edge?.trauma).toBe(1);
    expect(edge?.maxX).toBe(0);
    expect(edge?.maxY).toBe(0);
    expect(edge?.maxPitch).toBeCloseTo(Math.PI, 6);
    expect(edge?.maxYaw).toBeCloseTo(Math.PI, 6);
    expect(edge?.maxRoll).toBeCloseTo(Math.PI, 6);

    addShake(engine, camera, 0, { maxAngle: 0 });
    const zero = shakeOf(engine, camera);
    expect(zero?.trauma).toBe(1);
    expect(zero?.maxPitch).toBe(0);
    expect(zero?.maxYaw).toBe(0);
    expect(zero?.maxRoll).toBe(0);
  });

  it("a rejected call leaves the trauma and options of a running shake as they were", async () => {
    const engine = await makeEngine();
    const camera = addCamera(engine, { projectionType: 1 });
    addShake(engine, camera, 0.5, { decay: 2, maxAngle: 0.1 });
    const add = verb("addCameraShake");
    const thrown = thrownBy(() => add(engine, camera, 0.4, { decay: 5, maxAngle: 10 }));
    const after = shakeOf(engine, camera);

    expect(codeOf(thrown)).toBe("CAMERA:INVALID_SHAKE_OPTIONS");
    expect(after?.trauma).toBeCloseTo(0.5, 5);
    expect(after?.decay).toBeCloseTo(2, 5);
    expect(after?.maxRoll).toBeCloseTo(0.1, 5);
  });
});
