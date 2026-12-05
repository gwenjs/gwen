/**
 * A mesh collider built from a baked BVH url or in a worker loads in its own engine, after an
 * await, with no engine current. A ball dropped on the mesh is the observable effect.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { defineActor, definePrefab, useEntityId } from "../../src/actor/index.js";
import { defineComponent, Types, type EntityId } from "../../src/index.js";
import { createRealEngine } from "./harness.js";
import "../../../physics3d/src/augment";
import { build_bvh_buffer, initSync } from "../../../physics3d/wasm/bvh/gwen_core.js";
import { Physics3DPlugin } from "../../../physics3d/src/plugin/index";
import { useDynamicBody } from "../../../physics3d/src/composables/use-dynamic-body";
import { useStaticBody } from "../../../physics3d/src/composables/use-static-body";
import { useSphereCollider } from "../../../physics3d/src/composables/use-sphere-collider";
import { useMeshCollider } from "../../../physics3d/src/composables/use-mesh-collider";
import { preloadMeshCollider, type PreloadedBvhHandle } from "../../../physics3d/src/plugin/bvh";
import type { MeshColliderHandle3D, Physics3DAPI } from "../../../physics3d/src/types";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const BVH_WASM_BYTES = readFileSync(
  fileURLToPath(new URL("../../../physics3d/wasm/bvh/gwen_core_bg.wasm", import.meta.url)),
);

const DT = 1 / 60;
const DROP_FRAMES = 90;
const DROP_Y = 3;
const GROUND_HALF_X = 10;
const GROUND_HALF_Z = 1.5;
/** A ball of radius 0.5 resting on a ground at y = 0 has its centre near 0.5. */
const BALL_RADIUS = 0.5;
const BOUNCY = 0.9;
/** Measured on an inline mesh (physics3d-mesh-collider-material.test.ts): 0.511 and 0.034. */
const MIN_REBOUND = 0.3;
const MIN_GAIN = 0.25;
/** 16 x 16 cells of two triangles each: 512 triangles, above BVH_WORKER_THRESHOLD (500). */
const GRID_CELLS = 16;
/** Index 6 of the GBVH header is the Rapier minor version (bvh-worker-wasm.test.ts). */
const RAPIER_MINOR_BYTE = 6;

const Marker = defineComponent({
  name: "Physics3dMeshColliderBvhMarker",
  schema: { v: Types.u32 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 1 } }]);

beforeAll(() => {
  initSync({ module: BVH_WASM_BYTES });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Mesh {
  vertices: Float32Array;
  indices: Uint32Array;
}

/** One flat quad on y = 0 from x = -10 to 10 and z = -1.5 to 1.5. */
function quad(): Mesh {
  const x = GROUND_HALF_X;
  const w = GROUND_HALF_Z;
  return {
    vertices: new Float32Array([-x, 0, -w, x, 0, -w, -x, 0, w, x, 0, w]),
    indices: new Uint32Array([0, 2, 1, 1, 2, 3]),
  };
}

/** The same ground cut in GRID_CELLS x GRID_CELLS cells: still flat on y = 0. */
function grid(): Mesh {
  const side = GRID_CELLS + 1;
  const vertices = new Float32Array(side * side * 3);
  for (let row = 0; row < side; row += 1) {
    for (let col = 0; col < side; col += 1) {
      const at = (row * side + col) * 3;
      vertices[at] = -GROUND_HALF_X + (2 * GROUND_HALF_X * col) / GRID_CELLS;
      vertices[at + 2] = -GROUND_HALF_Z + (2 * GROUND_HALF_Z * row) / GRID_CELLS;
    }
  }
  const indices = new Uint32Array(GRID_CELLS * GRID_CELLS * 6);
  let n = 0;
  for (let row = 0; row < GRID_CELLS; row += 1) {
    for (let col = 0; col < GRID_CELLS; col += 1) {
      const a = row * side + col;
      indices.set([a, a + side, a + 1, a + 1, a + side, a + side + 1], n);
      n += 6;
    }
  }
  return { vertices, indices };
}

function bake(mesh: Mesh): Uint8Array {
  return build_bvh_buffer(mesh.vertices, mesh.indices);
}

function bumpHeaderByte(bytes: Uint8Array, index: number): Uint8Array {
  const copy = new Uint8Array(bytes);
  copy[index] = ((copy[index] ?? 0) + 1) & 0xff;
  return copy;
}

/** `fetch` answers each url with its bytes. A url with no entry is a 404. */
function stubFetch(files: Record<string, Uint8Array>): void {
  vi.stubGlobal("fetch", async (url: string) => {
    const bytes = files[url];
    return bytes === undefined
      ? new Response(null, { status: 404 })
      : new Response(new Uint8Array(bytes));
  });
}

/**
 * `fetch` that answers only after `release()`, so the test decides which engine is current.
 * `null` answers a 404.
 */
function stubGatedFetch(bytes: Uint8Array | null): () => void {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal("fetch", async () => {
    await gate;
    return bytes === null
      ? new Response(null, { status: 404 })
      : new Response(new Uint8Array(bytes));
  });
  return release;
}

type WorkerReply = (job: { id: number; vertices: Float32Array; indices: Uint32Array }) => {
  bvhBytes: Uint8Array | null;
  error: string | null;
};

/** `getBvhWorker()` keeps its first worker for the life of the module: the reply is read per job. */
let workerReply: WorkerReply | null = null;

class StubWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  postMessage(job: { id: number; vertices: Float32Array; indices: Uint32Array }): void {
    const answer = workerReply?.(job) ?? { bvhBytes: null, error: "no reply" };
    setTimeout(() => this.onmessage?.({ data: { id: job.id, ...answer } }), 0);
  }
}

/** Replaces the thread only. `reply` runs the real `build_bvh_buffer` or answers an error. */
function stubWorker(reply: WorkerReply): void {
  workerReply = reply;
  vi.stubGlobal("Worker", StubWorker);
}

interface BallProps {
  y: number;
}

const BallActor = defineActor(Prefab, (props: BallProps): { id: EntityId } => {
  const id = useEntityId();
  useDynamicBody({
    mass: 1,
    linearDamping: 0,
    angularDamping: 0,
    fixedRotation: true,
    initialPosition: { x: 0, y: props.y, z: 0 },
  });
  useSphereCollider({ radius: BALL_RADIUS, restitution: 0, friction: 0 });
  return { id };
});

interface GroundProps {
  options: {
    __bvhUrl?: string;
    vertices?: Float32Array;
    indices?: Uint32Array;
    restitution?: number;
  };
}

const GroundActor = defineActor(
  Prefab,
  (props: GroundProps): { id: EntityId; mesh: MeshColliderHandle3D } => {
    const id = useEntityId();
    useStaticBody();
    return { id, mesh: useMeshCollider(props.options) };
  },
);

interface HandleGroundProps {
  bvh: PreloadedBvhHandle;
  restitution: number;
}

const HandleGroundActor = defineActor(
  Prefab,
  (props: HandleGroundProps): { id: EntityId; mesh: MeshColliderHandle3D } => {
    const id = useEntityId();
    useStaticBody();
    return { id, mesh: useMeshCollider(props.bvh, { restitution: props.restitution }) };
  },
);

type RealEngine = Awaited<ReturnType<typeof createRealEngine>>;

interface Spawned {
  physics: Physics3DAPI;
  mesh: MeshColliderHandle3D;
  ball: EntityId;
}

/** One engine with a ground and a ball above it. `fetch` or `Worker` are stubbed by the caller. */
async function spawn(
  handle: RealEngine,
  options: GroundProps["options"],
  dropY: number = DROP_Y,
): Promise<Spawned> {
  await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: -9.81, z: 0 } }));
  await handle.engine.use(BallActor._plugin);
  await handle.engine.use(GroundActor._plugin);
  const physics = handle.engine.inject("physics3d");
  return handle.engine.run(() => {
    const ground = GroundActor._instances.get(GroundActor._plugin.spawn({ options }))?.api;
    const ballApi = BallActor._instances.get(BallActor._plugin.spawn({ y: dropY }))?.api;
    if (ground === undefined || ballApi === undefined) throw new Error("expected two actors");
    return { physics, mesh: ground.mesh, ball: ballApi.id };
  });
}

/** One engine with a ground built from a handle `preloadMeshCollider(url)` returned, and a ball. */
async function spawnFromHandle(
  handle: RealEngine,
  url: string,
  restitution: number,
): Promise<Spawned> {
  await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: -9.81, z: 0 } }));
  await handle.engine.use(BallActor._plugin);
  await handle.engine.use(HandleGroundActor._plugin);
  const physics = handle.engine.inject("physics3d");
  const bvh = handle.engine.run(() => preloadMeshCollider(url));
  await bvh.ready;
  return handle.engine.run(() => {
    const spawned = HandleGroundActor._plugin.spawn({ bvh, restitution });
    const ground = HandleGroundActor._instances.get(spawned)?.api;
    const ballApi = BallActor._instances.get(BallActor._plugin.spawn({ y: DROP_Y }))?.api;
    if (ground === undefined || ballApi === undefined) throw new Error("expected two actors");
    return { physics, mesh: ground.mesh, ball: ballApi.id };
  });
}

function ballY(physics: Physics3DAPI, ball: EntityId): number {
  const position = physics.getBodyState(ball)?.position;
  if (position === null || position === undefined) throw new Error("expected a body position");
  return position.y;
}

/** Heights of the ball after each frame. */
async function drop(handle: RealEngine, s: Spawned, frames: number): Promise<number[]> {
  const ys: number[] = [];
  for (let frame = 0; frame < frames; frame += 1) {
    await handle.advance(1, DT);
    ys.push(ballY(s.physics, s.ball));
  }
  return ys;
}

/** Height gained from the lowest point of the first fall to the highest point of the rebound. */
function rebound(ys: number[]): number {
  const low = ys.findIndex((y, i) => i + 1 < ys.length && (ys[i + 1] ?? y) > y);
  if (low < 0) return 0;
  return Math.max(...ys.slice(low)) - (ys[low] ?? 0);
}

async function withEngine<T>(body: (handle: RealEngine) => Promise<T>): Promise<T> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 16 });
  try {
    return await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** The load as the plugin tracks it: the handle does not reject `ready` yet. */
function loadOf(s: Spawned): Promise<void> {
  const load = s.physics._getBvhLoadState(s.mesh.colliderId);
  if (load === null) throw new Error("expected a load in flight");
  return load.ready;
}

async function rejection(promise: Promise<unknown>): Promise<{ code: unknown; message: string }> {
  try {
    await promise;
  } catch (err: unknown) {
    const code = typeof err === "object" && err !== null && "code" in err ? err.code : undefined;
    return { code, message: err instanceof Error ? err.message : "" };
  }
  return { code: "resolved", message: "the promise resolved" };
}

/** One macrotask: the stub worker answers and a settled promise runs its handlers. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

const BUILD_FAILURE = "The BVH build ran out of memory.";

describe("physics3d mesh collider from a baked or worker-built BVH", () => {
  it("a mesh collider from a baked BVH url becomes active and holds a falling ball", async () => {
    stubFetch({ "/bvh/ground.bin": bake(quad()) });
    await withEngine(async (handle) => {
      const s = await spawn(handle, { __bvhUrl: "/bvh/ground.bin" });
      await s.mesh.ready;
      const ys = await drop(handle, s, DROP_FRAMES);
      expect(s.mesh.status).toBe("active");
      expect(Math.min(...ys)).toBeGreaterThan(0);
    });
  });

  it("a baked mesh collider keeps its restitution", async () => {
    stubFetch({ "/bvh/ground.bin": bake(quad()) });
    const heights = async (restitution: number): Promise<number> =>
      withEngine(async (handle) => {
        const s = await spawn(handle, { __bvhUrl: "/bvh/ground.bin", restitution });
        await s.mesh.ready;
        return rebound(await drop(handle, s, DROP_FRAMES));
      });
    const bouncy = await heights(BOUNCY);
    const flat = await heights(0);
    expect(bouncy).toBeGreaterThan(MIN_REBOUND);
    expect(bouncy - flat).toBeGreaterThan(MIN_GAIN);
  });

  it("a mesh collider from a preloaded handle keeps its restitution", async () => {
    stubFetch({ "/bvh/ground.bin": bake(quad()) });
    const heights = async (restitution: number): Promise<number> =>
      withEngine(async (handle) => {
        const s = await spawnFromHandle(handle, "/bvh/ground.bin", restitution);
        await s.mesh.ready;
        return rebound(await drop(handle, s, DROP_FRAMES));
      });
    const bouncy = await heights(BOUNCY);
    const flat = await heights(0);
    expect(bouncy).toBeGreaterThan(MIN_REBOUND);
    expect(bouncy - flat).toBeGreaterThan(MIN_GAIN);
  });

  it("a baked BVH for another Rapier version ends the load with PHYSICS3D:BVH_LOAD_FAILED", async () => {
    stubFetch({ "/bvh/other.bin": bumpHeaderByte(bake(quad()), RAPIER_MINOR_BYTE) });
    await withEngine(async (handle) => {
      const s = await spawn(handle, { __bvhUrl: "/bvh/other.bin" });
      const failure = await rejection(loadOf(s));
      expect(failure.code).toBe("PHYSICS3D:BVH_LOAD_FAILED");
      expect(failure.message).toContain("baked for another Rapier version");
    });
  });

  it("an empty baked BVH buffer ends the load with PHYSICS3D:BVH_LOAD_FAILED", async () => {
    stubFetch({ "/bvh/empty.bin": new Uint8Array(0) });
    await withEngine(async (handle) => {
      const s = await spawn(handle, { __bvhUrl: "/bvh/empty.bin" });
      const failure = await rejection(loadOf(s));
      expect(failure.code).toBe("PHYSICS3D:BVH_LOAD_FAILED");
      expect(failure.message).toContain("shorter than the 8-byte header");
    });
  });

  it("two baked mesh colliders that share one BVH url both become active", async () => {
    stubFetch({ "/bvh/ground.bin": bake(quad()) });
    await withEngine(async (handle) => {
      const first = await spawn(handle, { __bvhUrl: "/bvh/ground.bin" });
      const second = handle.engine.run(() => {
        const api = GroundActor._instances.get(
          GroundActor._plugin.spawn({ options: { __bvhUrl: "/bvh/ground.bin" } }),
        )?.api;
        if (api === undefined) throw new Error("expected a ground actor");
        return api.mesh;
      });
      await Promise.all([first.mesh.ready, second.ready]);
      expect([first.mesh.status, second.status]).toEqual(["active", "active"]);
    });
  });

  it("a worker-built mesh collider of 512 triangles holds a falling ball", async () => {
    stubWorker(({ vertices, indices }) => ({
      bvhBytes: build_bvh_buffer(vertices, indices),
      error: null,
    }));
    await withEngine(async (handle) => {
      const s = await spawn(handle, grid());
      await loadOf(s).catch(() => undefined);
      const ys = await drop(handle, s, DROP_FRAMES);
      expect(Math.min(...ys)).toBeGreaterThan(0);
    });
  });

  it("a baked mesh collider resolved while another engine is current loads into its own engine", async () => {
    const release = stubGatedFetch(bake(quad()));
    const a = await createRealEngine({ variant: "physics3d", maxEntities: 16 });
    const b = await createRealEngine({ variant: "physics3d", maxEntities: 16 });
    try {
      const s = await spawn(a, { __bvhUrl: "/bvh/ground.bin" });
      await b.engine.use(Physics3DPlugin({ gravity: { x: 0, y: -9.81, z: 0 } }));
      b.engine.activate();
      try {
        release();
        await s.mesh.ready;
      } finally {
        b.engine.deactivate();
      }
      const ys = await drop(a, s, DROP_FRAMES);
      expect(s.mesh.status).toBe("active");
      expect(Math.min(...ys)).toBeGreaterThan(0);
    } finally {
      await b.dispose();
      await a.dispose();
    }
  });

  it("a baked BVH for another Rapier version rejects ready with PHYSICS3D:BVH_LOAD_FAILED", async () => {
    stubFetch({ "/bvh/other.bin": bumpHeaderByte(bake(quad()), RAPIER_MINOR_BYTE) });
    await withEngine(async (handle) => {
      const s = await spawn(handle, { __bvhUrl: "/bvh/other.bin" });
      const failure = await rejection(s.mesh.ready);
      expect(failure.code).toBe("PHYSICS3D:BVH_LOAD_FAILED");
      expect(failure.message).toContain("baked for another Rapier version");
      expect(s.mesh.status).toBe("error");
    });
  });

  it("an empty baked BVH buffer rejects ready with PHYSICS3D:BVH_LOAD_FAILED", async () => {
    stubFetch({ "/bvh/empty.bin": new Uint8Array(0) });
    await withEngine(async (handle) => {
      const s = await spawn(handle, { __bvhUrl: "/bvh/empty.bin" });
      const failure = await rejection(s.mesh.ready);
      expect(failure.code).toBe("PHYSICS3D:BVH_LOAD_FAILED");
      expect(failure.message).toContain("shorter than the 8-byte header");
      expect(s.mesh.status).toBe("error");
    });
  });

  it("a worker-built mesh collider of 512 triangles is ready once the BVH is loaded", async () => {
    stubWorker(({ vertices, indices }) => ({
      bvhBytes: build_bvh_buffer(vertices, indices),
      error: null,
    }));
    await withEngine(async (handle) => {
      const s = await spawn(handle, grid());
      await s.mesh.ready;
      const ys = await drop(handle, s, DROP_FRAMES);
      expect(Math.min(...ys)).toBeGreaterThan(0);
    });
  });

  it("a worker-built mesh collider whose build fails ends in status error with PHYSICS3D:BVH_LOAD_FAILED", async () => {
    stubWorker(() => ({ bvhBytes: null, error: BUILD_FAILURE }));
    await withEngine(async (handle) => {
      const s = await spawn(handle, grid());
      expect(s.mesh.status).toBe("loading");
      const failure = await rejection(s.mesh.ready);
      expect(failure.code).toBe("PHYSICS3D:BVH_LOAD_FAILED");
      expect(failure.message).toContain(BUILD_FAILURE);
      expect(s.mesh.status).toBe("error");
    });
  });

  it("an engine disposed while a BVH fetch is pending ends the load with PHYSICS3D:NOT_INITIALIZED", async () => {
    const release = stubGatedFetch(bake(quad()));
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 16 });
    try {
      const s = await spawn(handle, { __bvhUrl: "/bvh/ground.bin" });
      let outcome: { code: unknown; message: string } = { code: "pending", message: "" };
      void rejection(s.mesh.ready).then((failure) => {
        outcome = failure;
      });
      // No release before the assert: only the dispose can settle the load.
      await handle.dispose();
      await nextTask();
      expect(outcome.code).toBe("PHYSICS3D:NOT_INITIALIZED");
      expect(outcome.message).toContain(
        "The physics3d engine was disposed before the BVH load ended.",
      );
      expect(s.mesh.status).toBe("error");
      release();
      await nextTask();
      expect(s.mesh.status).toBe("error");
    } finally {
      await handle.dispose();
      release();
    }
  });

  it("abort() after a baked mesh collider is ready keeps it active and holding the ball", async () => {
    stubFetch({ "/bvh/ground.bin": bake(quad()) });
    await withEngine(async (handle) => {
      const s = await spawn(handle, { __bvhUrl: "/bvh/ground.bin" });
      await s.mesh.ready;
      s.mesh.abort();
      const ys = await drop(handle, s, DROP_FRAMES);
      expect(s.mesh.status).toBe("active");
      expect(Math.min(...ys)).toBeGreaterThan(0);
    });
  });

  it("rebuild() while a baked BVH fetch is pending keeps the rebuilt collider active after the fetch ends", async () => {
    // A 404 rejects the load even once it is cancelled: a late settle would turn the status to "error".
    const release = stubGatedFetch(null);
    try {
      await withEngine(async (handle) => {
        const s = await spawn(handle, { __bvhUrl: "/bvh/missing.bin" });
        const ground = quad();
        await s.mesh.rebuild(ground.vertices, ground.indices);
        release();
        await nextTask();
        const ys = await drop(handle, s, DROP_FRAMES);
        expect(s.mesh.status).toBe("active");
        expect(Math.min(...ys)).toBeGreaterThan(0);
      });
    } finally {
      release();
    }
  });

  it("rebuild() that fails while a baked BVH fetch is pending keeps the late BVH out of the world", async () => {
    // A valid BVH that lands after the failed rebuild would hold the ball.
    const release = stubGatedFetch(bake(quad()));
    try {
      await withEngine(async (handle) => {
        const s = await spawn(handle, { __bvhUrl: "/bvh/ground.bin" });
        const failure = await rejection(s.mesh.rebuild(new Float32Array(0), new Uint32Array(0)));
        release();
        await nextTask();
        const ys = await drop(handle, s, DROP_FRAMES);
        expect(failure.code).toBe("PHYSICS3D:MESH_REBUILD_FAILED");
        expect(s.mesh.status).toBe("error");
        expect(Math.min(...ys)).toBeLessThan(0);
      });
    } finally {
      release();
    }
  });

  it("a failed worker-built mesh collider raises no unhandled rejection when nobody reads ready", async () => {
    stubWorker(() => ({ bvhBytes: null, error: BUILD_FAILURE }));
    const seen: unknown[] = [];
    const onRejection = (reason: unknown): void => {
      seen.push(reason);
    };
    process.on("unhandledRejection", onRejection);
    try {
      await withEngine(async (handle) => {
        const s = await spawn(handle, grid());
        await nextTask();
        await nextTask();
        expect(seen).toEqual([]);
        expect(s.mesh.status).toBe("error");
      });
    } finally {
      process.off("unhandledRejection", onRejection);
    }
  });
});
