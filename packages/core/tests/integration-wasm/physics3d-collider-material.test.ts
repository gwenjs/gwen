/**
 * Collider restitution and friction on a real physics3d engine.
 * Actors pass the numbers through useSphereCollider, useBoxCollider, useCapsuleCollider and
 * useConvexCollider. A bounce or a slide on a static ground is the observable effect.
 */
import { describe, expect, it } from "vitest";
import { GwenWasmError } from "../../src/index.js";
import { defineActor, definePrefab, useEntityId } from "../../src/actor/index.js";
import { defineComponent, Types, type EntityId } from "../../src/index.js";
import { createRealEngine } from "./harness.js";
import "../../../physics3d/src/augment";
import { Physics3DPlugin } from "../../../physics3d/src/plugin/index";
import { useDynamicBody } from "../../../physics3d/src/composables/use-dynamic-body";
import { useStaticBody } from "../../../physics3d/src/composables/use-static-body";
import { useBoxCollider } from "../../../physics3d/src/composables/use-box-collider";
import { useSphereCollider } from "../../../physics3d/src/composables/use-sphere-collider";
import { useCapsuleCollider } from "../../../physics3d/src/composables/use-capsule-collider";
import { useConvexCollider } from "../../../physics3d/src/composables/use-convex-collider";
import type { Physics3DAPI } from "../../../physics3d/src/types";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const DT = 1 / 60;
/** The first rebound happens well inside this window (drop of two metres). */
const BOUNCE_FRAMES = 90;
const SLIDE_FRAMES = 30;
const SLIDE_SPEED = 5;
/** Gap between two scenarios on the z axis, so the bodies never touch each other. */
const LANE = 4;

const Marker = defineComponent({
  name: "Physics3dColliderMaterialMarker",
  schema: { v: Types.u32 },
});

const Prefab = definePrefab([{ def: Marker, defaults: { v: 1 } }]);

type Shape = "sphere" | "box" | "capsule" | "convex";

interface MaterialOptions {
  material?: string;
  restitution?: number;
  friction?: number;
}

interface BallProps {
  shape: Shape;
  z: number;
  y: number;
  vx: number;
  mat: MaterialOptions;
}

/** Eight corners of a box. The hull matches a box of the same half-extent. */
function boxCorners(half: number): Float32Array {
  const h = half;
  return new Float32Array([
    -h,
    -h,
    -h,
    h,
    -h,
    -h,
    h,
    h,
    -h,
    -h,
    h,
    -h,
    -h,
    -h,
    h,
    h,
    -h,
    h,
    h,
    h,
    h,
    -h,
    h,
    h,
  ]);
}

const HULL = boxCorners(0.5);

const BallActor = defineActor(Prefab, (props: BallProps): { id: EntityId } => {
  const id = useEntityId();
  useDynamicBody({
    mass: 1,
    linearDamping: 0,
    angularDamping: 0,
    fixedRotation: true,
    initialPosition: { x: 0, y: props.y, z: props.z },
    initialLinearVelocity: { x: props.vx },
  });
  if (props.shape === "sphere") {
    useSphereCollider({ radius: 0.5, ...props.mat });
  } else if (props.shape === "box") {
    useBoxCollider({ w: 1, h: 1, d: 1, ...props.mat });
  } else if (props.shape === "capsule") {
    useCapsuleCollider({ radius: 0.3, height: 0.6, ...props.mat });
  } else {
    useConvexCollider({ vertices: HULL, ...props.mat });
  }
  return { id };
});

interface GroundProps {
  friction: number;
}

/** Wide static slab centred on the origin, top face at y = 0.5. */
const GroundActor = defineActor(Prefab, (props: GroundProps): { id: EntityId } => {
  const id = useEntityId();
  useStaticBody();
  useBoxCollider({ w: 200, h: 1, d: 200, friction: props.friction });
  return { id };
});

interface Scenario {
  shape: Shape;
  mat: MaterialOptions;
  /** Start height. A resting body starts a hair above the ground top (0.5 + half size). */
  y?: number;
  /** Initial horizontal speed. */
  vx?: number;
}

interface Trace {
  /** Height of the body centre after each frame. */
  ys: number[];
  /** Horizontal speed after each frame. */
  vxs: number[];
}

type RealEngine = Awaited<ReturnType<typeof createRealEngine>>;

async function startWorld(handle: RealEngine): Promise<Physics3DAPI> {
  await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: -9.81, z: 0 } }));
  await handle.engine.use(BallActor._plugin);
  await handle.engine.use(GroundActor._plugin);
  return handle.engine.inject("physics3d");
}

function instanceId(spawned: EntityId): EntityId {
  const api = BallActor._instances.get(spawned)?.api;
  if (api === undefined) throw new Error("expected an actor instance");
  return api.id;
}

function bodyY(physics: Physics3DAPI, id: EntityId): number {
  const state = physics.getBodyState(id);
  if (state?.position === null || state?.position === undefined) {
    throw new Error("expected a physics body position");
  }
  return state.position.y;
}

function bodyVx(physics: Physics3DAPI, id: EntityId): number {
  const velocity = physics.getLinearVelocity(id);
  if (velocity === undefined) throw new Error("expected a linear velocity");
  return velocity.x;
}

/** Spawns every scenario on its own lane, steps `frames` frames and records each body. */
async function simulate(
  handle: RealEngine,
  scenarios: Scenario[],
  frames: number,
  groundFriction = 0,
): Promise<Trace[]> {
  const physics = await startWorld(handle);
  // Two engines may install the same actor: spawn names the engine through run().
  const ids = handle.engine.run(() => {
    GroundActor._plugin.spawn({ friction: groundFriction });
    return scenarios.map((s, i) =>
      instanceId(
        BallActor._plugin.spawn({
          shape: s.shape,
          z: i * LANE,
          y: s.y ?? 3,
          vx: s.vx ?? 0,
          mat: s.mat,
        }),
      ),
    );
  });
  const traces: Trace[] = scenarios.map(() => ({ ys: [], vxs: [] }));
  for (let frame = 0; frame < frames; frame += 1) {
    await handle.advance(1, DT);
    ids.forEach((id, i) => {
      traces[i]?.ys.push(bodyY(physics, id));
      traces[i]?.vxs.push(bodyVx(physics, id));
    });
  }
  return traces;
}

async function run(
  scenarios: Scenario[],
  frames: number,
  groundFriction?: number,
): Promise<Trace[]> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
  try {
    return await simulate(handle, scenarios, frames, groundFriction);
  } finally {
    await handle.dispose();
  }
}

/**
 * Height gained after the first contact: from the lowest point of the fall to the highest
 * point of the rebound. A body that does not bounce gains nothing.
 */
function rebound(trace: Trace): number {
  const { ys } = trace;
  const low = ys.findIndex((y, i) => i + 1 < ys.length && (ys[i + 1] ?? y) > y);
  if (low < 0) return 0;
  return Math.max(...ys.slice(low)) - (ys[low] ?? 0);
}

function trace(traces: Trace[], i: number): Trace {
  const found = traces[i];
  if (found === undefined) throw new Error("expected a trace");
  return found;
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

function requireWasmError(err: unknown, code: string, exportName: string): void {
  expect(err).toBeInstanceOf(GwenWasmError);
  if (!(err instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
  expect(err.code).toBe(code);
  expect(err.exportName).toBe(exportName);
}

const BOUNCY = 0.9;
/** Measured rebound: 0.39 (capsule 0.41) for restitution 0.9 against a ground of 0, 0.17 for rubber. */
const MIN_REBOUND = 0.3;
const MIN_GAIN = 0.25;
const MIN_RUBBER_REBOUND = 0.1;
/** Measured rebound of a body whose restitution is 0: 0, and 0.08 for a capsule. */
const FLAT_REBOUND = 0.01;
/** Measured speed after 30 frames: 5 with both frictions 0, 0.1 with friction 2, 2.06 for rubber. */
const KEPT_SPEED = SLIDE_SPEED * 0.9;
const LOST_SPEED = SLIDE_SPEED * 0.6;

function expectBounce(bouncy: number, flat: number): void {
  expect(bouncy).toBeGreaterThan(MIN_REBOUND);
  expect(bouncy - flat).toBeGreaterThan(MIN_GAIN);
}

/** Same shape twice: restitution 0.9 against restitution 0. */
async function bounceVersusFlat(shape: Shape): Promise<[number, number]> {
  const traces = await run(
    [
      { shape, mat: { restitution: BOUNCY } },
      { shape, mat: { restitution: 0 } },
    ],
    BOUNCE_FRAMES,
  );
  return [rebound(trace(traces, 0)), rebound(trace(traces, 1))];
}

describe("physics3d collider material", () => {
  it("a sphere with restitution 0.9 bounces higher than a sphere with restitution 0", async () => {
    const [bouncy, flat] = await bounceVersusFlat("sphere");
    expectBounce(bouncy, flat);
  });

  it("a box with restitution 0.9 bounces higher than a box with restitution 0", async () => {
    const [bouncy, flat] = await bounceVersusFlat("box");
    expectBounce(bouncy, flat);
  });

  it("a capsule with restitution 0.9 bounces higher than a capsule with restitution 0", async () => {
    const [bouncy, flat] = await bounceVersusFlat("capsule");
    expectBounce(bouncy, flat);
  });

  it("a convex hull with restitution 0.9 bounces higher than a convex hull with restitution 0", async () => {
    const [bouncy, flat] = await bounceVersusFlat("convex");
    expectBounce(bouncy, flat);
  });

  it("a box with friction 2 slows a slide that a box with friction 0 keeps", async () => {
    const rest = 1.001;
    const traces = await run(
      [
        { shape: "box", mat: { friction: 2 }, y: rest, vx: SLIDE_SPEED },
        { shape: "box", mat: { friction: 0 }, y: rest, vx: SLIDE_SPEED },
      ],
      SLIDE_FRAMES,
      0,
    );
    const rough = trace(traces, 0).vxs[SLIDE_FRAMES - 1] ?? Number.NaN;
    const smooth = trace(traces, 1).vxs[SLIDE_FRAMES - 1] ?? Number.NaN;
    expect(smooth).toBeGreaterThan(KEPT_SPEED);
    expect(rough).toBeLessThan(LOST_SPEED);
  });

  it("an explicit restitution 0 overrides the rubber preset", async () => {
    const traces = await run(
      [
        { shape: "sphere", mat: { material: "rubber" } },
        { shape: "sphere", mat: { material: "rubber", restitution: 0 } },
      ],
      BOUNCE_FRAMES,
    );
    expect(rebound(trace(traces, 0))).toBeGreaterThan(MIN_RUBBER_REBOUND);
    expect(rebound(trace(traces, 1))).toBeLessThan(FLAT_REBOUND);
  });

  it("an explicit friction overrides the rubber preset friction and the preset restitution stays", async () => {
    const rest = 1.001;
    const slide = await run(
      [
        { shape: "box", mat: { material: "rubber" }, y: rest, vx: SLIDE_SPEED },
        { shape: "box", mat: { material: "rubber", friction: 0 }, y: rest, vx: SLIDE_SPEED },
      ],
      SLIDE_FRAMES,
      0,
    );
    expect(trace(slide, 0).vxs[SLIDE_FRAMES - 1] ?? Number.NaN).toBeLessThan(LOST_SPEED);
    expect(trace(slide, 1).vxs[SLIDE_FRAMES - 1] ?? Number.NaN).toBeGreaterThan(KEPT_SPEED);

    const bounce = await run(
      [
        { shape: "box", mat: { material: "rubber", friction: 0 } },
        { shape: "box", mat: {} },
      ],
      BOUNCE_FRAMES,
    );
    expect(rebound(trace(bounce, 0))).toBeGreaterThan(MIN_RUBBER_REBOUND);
    expect(rebound(trace(bounce, 1))).toBeLessThan(FLAT_REBOUND);
  });

  it("a non-finite friction throws PHYSICS3D:INVALID_COLLIDER from useSphereCollider", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    try {
      await startWorld(handle);
      const err = caught(() =>
        handle.engine.run(() =>
          BallActor._plugin.spawn({
            shape: "sphere",
            z: 0,
            y: 3,
            vx: 0,
            mat: { friction: Number.NaN },
          }),
        ),
      );
      requireWasmError(err, "PHYSICS3D:INVALID_COLLIDER", "physics3d_add_sphere_collider");
    } finally {
      await handle.dispose();
    }
  });

  it("a non-finite restitution throws PHYSICS3D:INVALID_COLLIDER from useBoxCollider", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    try {
      await startWorld(handle);
      const err = caught(() =>
        handle.engine.run(() =>
          BallActor._plugin.spawn({
            shape: "box",
            z: 0,
            y: 3,
            vx: 0,
            mat: { restitution: Number.POSITIVE_INFINITY },
          }),
        ),
      );
      requireWasmError(err, "PHYSICS3D:INVALID_COLLIDER", "physics3d_add_box_collider");
    } finally {
      await handle.dispose();
    }
  });

  it("two engines with different restitution bounce independently", async () => {
    const first = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    try {
      const second = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
      try {
        const [bouncy, flat] = await Promise.all([
          simulate(first, [{ shape: "sphere", mat: { restitution: BOUNCY } }], BOUNCE_FRAMES),
          simulate(second, [{ shape: "sphere", mat: { restitution: 0 } }], BOUNCE_FRAMES),
        ]);
        expectBounce(rebound(trace(bouncy, 0)), rebound(trace(flat, 0)));
      } finally {
        await second.dispose();
      }
    } finally {
      await first.dispose();
    }
  });
});
