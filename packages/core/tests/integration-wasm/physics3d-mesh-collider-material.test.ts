/**
 * Mesh collider restitution, friction and material on a real physics3d engine.
 * An actor passes the numbers through useMeshCollider. A bounce or a slide on a static mesh
 * ground is the observable effect.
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
import { useMeshCollider } from "../../../physics3d/src/composables/use-mesh-collider";
import type { MeshColliderHandle3D, Physics3DAPI } from "../../../physics3d/src/types";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const DT = 1 / 60;
/** The first rebound happens well inside this window (drop of three metres). */
const BOUNCE_FRAMES = 90;
const SLIDE_FRAMES = 30;
const SLIDE_SPEED = 5;
/** Gap between two scenarios on the z axis, so the bodies never touch each other. */
const LANE = 4;
/** Half length of a mesh ground along x, half width along z. A lane is wider than a ground. */
const GROUND_HALF_X = 10;
const GROUND_HALF_Z = 1.5;
/** The mesh ground is flat on y = 0, so a box of 1 m rests with its centre at 0.5. */
const SLIDE_START_Y = 0.501;
const DROP_Y = 3;
/** Largest f32 as a double, and the first double the f32 conversion turns into infinity. */
const F32_MAX = 3.4028234663852886e38;
const PAST_F32_MAX = 1e39;

const Marker = defineComponent({
  name: "Physics3dMeshColliderMaterialMarker",
  schema: { v: Types.u32 },
});

const Prefab = definePrefab([{ def: Marker, defaults: { v: 1 } }]);

interface MeshMaterialOptions {
  material?: string;
  restitution?: number;
  friction?: number;
}

interface BallProps {
  shape: "sphere" | "box";
  z: number;
  y: number;
  vx: number;
}

/** The ball has neither bounce nor friction: the mesh ground decides both. */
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
    useSphereCollider({ radius: 0.5, restitution: 0, friction: 0 });
  } else {
    useBoxCollider({ w: 1, h: 1, d: 1, restitution: 0, friction: 0 });
  }
  return { id };
});

/** One flat quad on y = 0, centred on the lane at `z`. */
function groundVertices(z: number): Float32Array {
  const x = GROUND_HALF_X;
  const w = GROUND_HALF_Z;
  return new Float32Array([-x, 0, z - w, x, 0, z - w, -x, 0, z + w, x, 0, z + w]);
}

const GROUND_INDICES = new Uint32Array([0, 2, 1, 1, 2, 3]);

interface MeshProps {
  z: number;
  mat: MeshMaterialOptions;
}

const MeshActor = defineActor(
  Prefab,
  (props: MeshProps): { id: EntityId; mesh: MeshColliderHandle3D } => {
    const id = useEntityId();
    useStaticBody();
    const mesh = useMeshCollider({
      vertices: groundVertices(props.z),
      indices: GROUND_INDICES,
      ...props.mat,
    });
    return { id, mesh };
  },
);

interface Scenario {
  shape: "sphere" | "box";
  mat: MeshMaterialOptions;
  y?: number;
  vx?: number;
}

interface Trace {
  /** Height of the ball centre after each frame. */
  ys: number[];
  /** Horizontal speed after each frame. */
  vxs: number[];
}

type RealEngine = Awaited<ReturnType<typeof createRealEngine>>;

async function startWorld(handle: RealEngine): Promise<Physics3DAPI> {
  await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: -9.81, z: 0 } }));
  await handle.engine.use(BallActor._plugin);
  await handle.engine.use(MeshActor._plugin);
  return handle.engine.inject("physics3d");
}

function ballId(spawned: EntityId): EntityId {
  const api = BallActor._instances.get(spawned)?.api;
  if (api === undefined) throw new Error("expected a ball actor instance");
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

/** Steps `frames` frames and records the ball of each id. */
async function record(
  handle: RealEngine,
  physics: Physics3DAPI,
  ids: EntityId[],
  frames: number,
): Promise<Trace[]> {
  const traces: Trace[] = ids.map(() => ({ ys: [], vxs: [] }));
  for (let frame = 0; frame < frames; frame += 1) {
    await handle.advance(1, DT);
    ids.forEach((id, i) => {
      traces[i]?.ys.push(bodyY(physics, id));
      traces[i]?.vxs.push(bodyVx(physics, id));
    });
  }
  return traces;
}

/** Spawns every scenario on its own lane (a mesh ground and a ball), then records the balls. */
async function simulate(
  handle: RealEngine,
  scenarios: Scenario[],
  frames: number,
): Promise<Trace[]> {
  const physics = await startWorld(handle);
  const ids = handle.engine.run(() =>
    scenarios.map((s, i) => {
      MeshActor._plugin.spawn({ z: i * LANE, mat: s.mat });
      return ballId(
        BallActor._plugin.spawn({
          shape: s.shape,
          z: i * LANE,
          y: s.y ?? DROP_Y,
          vx: s.vx ?? 0,
        }),
      );
    }),
  );
  return record(handle, physics, ids, frames);
}

async function run(scenarios: Scenario[], frames: number): Promise<Trace[]> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
  try {
    return await simulate(handle, scenarios, frames);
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

function finalSpeed(traces: Trace[], i: number): number {
  return trace(traces, i).vxs[SLIDE_FRAMES - 1] ?? Number.NaN;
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
  expect(err.message.split("\n")[0]).toBe("[GWEN] collider refused: a value is not finite.");
}

const BOUNCY = 0.9;
/** Measured rebound: 0.511 for restitution 0.9, 0.230 for rubber, 0.034 for restitution 0. */
const MIN_REBOUND = 0.3;
const MIN_GAIN = 0.25;
const MIN_RUBBER_REBOUND = 0.1;
const FLAT_REBOUND = 0.1;
const KEPT_SPEED = SLIDE_SPEED * 0.9;
const LOST_SPEED = SLIDE_SPEED * 0.6;

function expectBounce(bouncy: number, flat: number): void {
  expect(bouncy).toBeGreaterThan(MIN_REBOUND);
  expect(bouncy - flat).toBeGreaterThan(MIN_GAIN);
}

describe("physics3d mesh collider material", () => {
  it("a mesh ground with restitution 0.9 bounces a ball higher than a mesh ground with restitution 0", async () => {
    const traces = await run(
      [
        { shape: "sphere", mat: { restitution: BOUNCY } },
        { shape: "sphere", mat: { restitution: 0 } },
      ],
      BOUNCE_FRAMES,
    );
    expectBounce(rebound(trace(traces, 0)), rebound(trace(traces, 1)));
  });

  it("a mesh ground with friction 2 slows a slide that a mesh ground with friction 0 keeps", async () => {
    const traces = await run(
      [
        { shape: "box", mat: { friction: 2 }, y: SLIDE_START_Y, vx: SLIDE_SPEED },
        { shape: "box", mat: { friction: 0 }, y: SLIDE_START_Y, vx: SLIDE_SPEED },
      ],
      SLIDE_FRAMES,
    );
    expect(finalSpeed(traces, 1)).toBeGreaterThan(KEPT_SPEED);
    expect(finalSpeed(traces, 0)).toBeLessThan(LOST_SPEED);
  });

  it("an explicit restitution 0 overrides the rubber preset on a mesh collider", async () => {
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

  it("an explicit friction overrides the rubber preset friction on a mesh collider and the preset restitution stays", async () => {
    const slide = await run(
      [
        { shape: "box", mat: { material: "rubber" }, y: SLIDE_START_Y, vx: SLIDE_SPEED },
        {
          shape: "box",
          mat: { material: "rubber", friction: 0 },
          y: SLIDE_START_Y,
          vx: SLIDE_SPEED,
        },
      ],
      SLIDE_FRAMES,
    );
    expect(finalSpeed(slide, 0)).toBeLessThan(LOST_SPEED);
    expect(finalSpeed(slide, 1)).toBeGreaterThan(KEPT_SPEED);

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

  it("a non-finite friction throws PHYSICS3D:INVALID_COLLIDER from useMeshCollider", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    try {
      await startWorld(handle);
      const err = caught(() =>
        handle.engine.run(() => MeshActor._plugin.spawn({ z: 0, mat: { friction: Number.NaN } })),
      );
      requireWasmError(err, "PHYSICS3D:INVALID_COLLIDER", "physics3d_add_mesh_collider");
    } finally {
      await handle.dispose();
    }
  });

  it("a mesh friction of the largest f32 is accepted and one past it throws PHYSICS3D:INVALID_COLLIDER", async () => {
    const accepted = await run(
      [{ shape: "box", mat: { friction: F32_MAX }, y: SLIDE_START_Y, vx: SLIDE_SPEED }],
      SLIDE_FRAMES,
    );
    expect(finalSpeed(accepted, 0)).toBeLessThan(LOST_SPEED);

    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    try {
      await startWorld(handle);
      const err = caught(() =>
        handle.engine.run(() => MeshActor._plugin.spawn({ z: 0, mat: { friction: PAST_F32_MAX } })),
      );
      requireWasmError(err, "PHYSICS3D:INVALID_COLLIDER", "physics3d_add_mesh_collider");
    } finally {
      await handle.dispose();
    }
  });

  it("two engines with different mesh restitution bounce independently", async () => {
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
