/**
 * A physics3d service call acts on the engine that made the service, whichever engine is current
 * when it runs, and a method taken off the service keeps working. Every case runs on the real
 * `gwen-core` WASM.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { useEngine } from "../../src/index.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics3d/src/augment";
import { build_bvh_buffer, initSync } from "../../../physics3d/wasm/bvh/gwen_core.js";
import { Physics3DPlugin } from "../../../physics3d/src/plugin/index";
import type { Physics3DAPI } from "../../../physics3d/src/types";

const BVH_WASM_BYTES = readFileSync(
  fileURLToPath(new URL("../../../physics3d/wasm/bvh/gwen_core_bg.wasm", import.meta.url)),
);

/** One flat triangle. `build_bvh_buffer` turns it into bytes a mesh collider can load. */
const TRIANGLE = {
  vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2]),
};

let bvhReady = false;

function ensureBvh(): void {
  if (bvhReady) return;
  initSync({ module: BVH_WASM_BYTES });
  bvhReady = true;
}

/** `fetch` records each url and answers with `bytes`. The previous `fetch` is restored. */
async function withFetch(
  bytes: Uint8Array,
  body: (fetches: string[]) => Promise<void>,
): Promise<void> {
  const fetches: string[] = [];
  const previous = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    fetches.push(url);
    return Promise.resolve(new Response(new Uint8Array(bytes)));
  };
  try {
    await body(fetches);
  } finally {
    globalThis.fetch = previous;
  }
}

async function settledLoad(physics: Physics3DAPI, colliderId: number): Promise<void> {
  const load = physics._getBvhLoadState(colliderId);
  expect(load).not.toBeNull();
  if (load === null) return;
  await load.ready;
}

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  const handles = opened.splice(0, opened.length);
  const errors: unknown[] = [];
  for (const handle of handles) {
    try {
      handle.engine.deactivate();
      await handle.dispose();
    } catch (err: unknown) {
      errors.push(err);
    }
  }
  if (errors.length > 0) throw errors[0];
});

async function openWorld(): Promise<{ handle: RealEngineHandle; physics: Physics3DAPI }> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
  let started = false;
  try {
    await handle.engine.use(Physics3DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0, z: 0 } }));
    opened.push(handle);
    started = true;
    return { handle, physics: handle.engine.inject("physics3d") };
  } finally {
    if (!started) await handle.dispose();
  }
}

describe("physics3d service and the current engine (real wasm)", () => {
  it("answers from its own engine while another engine is current, then while none is", async () => {
    const a = await openWorld();
    const b = await openWorld();
    // Same slot in both engines: only the engine of the service tells the two bodies apart.
    const idA = a.handle.engine.createEntity();
    const idB = b.handle.engine.createEntity();
    expect(idB).toBe(idA);
    a.physics.createBody(idA, { kind: "dynamic", initialPosition: { x: 1, y: 2, z: 3 } });

    b.handle.engine.activate();
    expect(a.physics.hasBody(idA)).toBe(true);
    expect(b.physics.hasBody(idB)).toBe(false);
    expect(a.physics.getBodyCount()).toBe(1);
    expect(b.physics.getBodyCount()).toBe(0);
    expect(a.physics.getBodyKind(idA)).toBe("dynamic");
    a.physics.setLinearVelocity(idA, { x: 3, y: 4, z: 5 });
    expect(a.physics.getLinearVelocity(idA)).toEqual({ x: 3, y: 4, z: 5 });
    expect(a.physics.getBodyState(idA)?.position).toEqual({ x: 1, y: 2, z: 3 });
    b.handle.engine.deactivate();

    expect(a.physics.hasBody(idA)).toBe(true);
    expect(a.physics.getBodyState(idA)?.position).toEqual({ x: 1, y: 2, z: 3 });
  });

  it("builds and moves a character controller with no engine current", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const idA = a.handle.engine.createEntity();
    const idB = b.handle.engine.createEntity();
    // Same slot: a move that hit B's controller would show up on B after the step.
    expect(idB).toBe(idA);
    const start = { x: 0, y: 2, z: 0 };
    a.physics.createBody(idA, {
      kind: "kinematic",
      initialPosition: start,
      colliders: [{ shape: { type: "box", halfX: 0.3, halfY: 0.5, halfZ: 0.3 } }],
    });
    b.physics.createBody(idB, {
      kind: "kinematic",
      initialPosition: start,
      colliders: [{ shape: { type: "box", halfX: 0.3, halfY: 0.5, halfZ: 0.3 } }],
    });
    const controllerA = a.physics.addCharacterController(idA);
    b.physics.addCharacterController(idB);
    // The query pipeline is filled on the first step. The move lands on the next one.
    await a.handle.advance(1, 1 / 60);
    await b.handle.advance(1, 1 / 60);
    const beforeB = b.physics.getBodyState(idB)?.position;
    expect(beforeB).toEqual(start);

    // `b` is current for the move. A's controller must still write A's body.
    b.handle.engine.activate();
    controllerA.move({ x: 60, y: 0, z: 0 }, 1 / 60);
    b.handle.engine.deactivate();

    await a.handle.advance(1, 1 / 60);
    await b.handle.advance(1, 1 / 60);
    expect(a.physics.getBodyState(idA)?.position.x).toBeGreaterThan(start.x);
    expect(b.physics.getBodyState(idB)?.position).toEqual(beforeB);
  });

  it("addCompoundCollider ids come from engine A when no engine is current", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const idA = a.handle.engine.createEntity();
    const idB = b.handle.engine.createEntity();
    a.physics.createBody(idA, { kind: "dynamic" });
    b.physics.createBody(idB, { kind: "dynamic" });
    a.handle.engine.deactivate();
    b.handle.engine.deactivate();

    const first = a.physics.addCompoundCollider(idA, {
      shapes: [
        { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
        { type: "sphere", radius: 0.25 },
      ],
    });
    const second = a.physics.addCompoundCollider(idA, {
      shapes: [{ type: "box", halfX: 0.2, halfY: 0.2, halfZ: 0.2 }],
    });
    expect(first?.colliderIds).toEqual([1, 2]);
    expect(second?.colliderIds).toEqual([3]);
    const onB = b.physics.addCompoundCollider(idB, {
      shapes: [{ type: "box", halfX: 0.2, halfY: 0.2, halfZ: 0.2 }],
    });
    expect(onB?.colliderIds).toEqual([1]);
  });

  it("addCompoundCollider ids come from engine A while engine B is current", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const idA = a.handle.engine.createEntity();
    const idB = b.handle.engine.createEntity();
    a.physics.createBody(idA, { kind: "dynamic" });
    b.physics.createBody(idB, { kind: "dynamic" });
    b.handle.engine.activate();

    const first = a.physics.addCompoundCollider(idA, {
      shapes: [
        { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
        { type: "sphere", radius: 0.25 },
      ],
    });
    const second = a.physics.addCompoundCollider(idA, {
      shapes: [{ type: "box", halfX: 0.2, halfY: 0.2, halfZ: 0.2 }],
    });
    expect(first?.colliderIds).toEqual([1, 2]);
    expect(second?.colliderIds).toEqual([3]);
    const onB = b.physics.addCompoundCollider(idB, {
      shapes: [{ type: "box", halfX: 0.2, halfY: 0.2, halfZ: 0.2 }],
    });
    expect(onB?.colliderIds).toEqual([1]);
  });

  it("a baked mesh collider loads through engine A cache when no engine is current", async () => {
    ensureBvh();
    const bytes = build_bvh_buffer(TRIANGLE.vertices, TRIANGLE.indices);
    const url = "/bvh/service-cache.bin";
    await withFetch(bytes, async (fetches) => {
      const a = await openWorld();
      const b = await openWorld();
      const idA = a.handle.engine.createEntity();
      const idB = b.handle.engine.createEntity();
      a.physics.createBody(idA, { kind: "fixed" });
      b.physics.createBody(idB, { kind: "fixed" });
      a.handle.engine.deactivate();
      b.handle.engine.deactivate();

      expect(
        a.physics.addCollider(idA, {
          shape: { type: "mesh", vertices: TRIANGLE.vertices, indices: TRIANGLE.indices },
          __bvhUrl: url,
          colliderId: 1,
        }),
      ).toBe(true);
      expect(
        a.physics.addCollider(idA, {
          shape: { type: "mesh", vertices: TRIANGLE.vertices, indices: TRIANGLE.indices },
          __bvhUrl: url,
          colliderId: 2,
        }),
      ).toBe(true);
      await settledLoad(a.physics, 1);
      await settledLoad(a.physics, 2);
      expect(fetches).toEqual([url]);

      expect(
        b.physics.addCollider(idB, {
          shape: { type: "mesh", vertices: TRIANGLE.vertices, indices: TRIANGLE.indices },
          __bvhUrl: url,
          colliderId: 1,
        }),
      ).toBe(true);
      await settledLoad(b.physics, 1);
      expect(fetches).toEqual([url, url]);
    });
  });

  it("a baked mesh collider loads through engine A cache while engine B is current", async () => {
    ensureBvh();
    const bytes = build_bvh_buffer(TRIANGLE.vertices, TRIANGLE.indices);
    const url = "/bvh/service-cache-b.bin";
    await withFetch(bytes, async (fetches) => {
      const a = await openWorld();
      const b = await openWorld();
      const idA = a.handle.engine.createEntity();
      const idB = b.handle.engine.createEntity();
      a.physics.createBody(idA, { kind: "fixed" });
      b.physics.createBody(idB, { kind: "fixed" });
      b.handle.engine.activate();

      expect(
        a.physics.addCollider(idA, {
          shape: { type: "mesh", vertices: TRIANGLE.vertices, indices: TRIANGLE.indices },
          __bvhUrl: url,
          colliderId: 1,
        }),
      ).toBe(true);
      expect(
        a.physics.addCollider(idA, {
          shape: { type: "mesh", vertices: TRIANGLE.vertices, indices: TRIANGLE.indices },
          __bvhUrl: url,
          colliderId: 2,
        }),
      ).toBe(true);
      await settledLoad(a.physics, 1);
      await settledLoad(a.physics, 2);
      expect(fetches).toEqual([url]);

      expect(
        b.physics.addCollider(idB, {
          shape: { type: "mesh", vertices: TRIANGLE.vertices, indices: TRIANGLE.indices },
          __bvhUrl: url,
          colliderId: 1,
        }),
      ).toBe(true);
      await settledLoad(b.physics, 1);
      expect(fetches).toEqual([url, url]);
    });
  });

  it("leaves the current engine as it was after a call", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const id = a.handle.engine.createEntity();
    a.physics.createBody(id, { kind: "dynamic" });
    b.handle.engine.run(() => {
      a.physics.setLinearVelocity(id, { x: 1, y: 1, z: 1 });
      expect(useEngine()).toBe(b.handle.engine);
    });
  });

  it("works when a method is taken off the service", async () => {
    const { handle, physics } = await openWorld();
    const { createBody, hasBody, setLinearVelocity, getLinearVelocity, setKinematicPosition } =
      physics;
    const dynamic = handle.engine.createEntity();
    createBody(dynamic, { kind: "dynamic", initialPosition: { x: 7, y: 8, z: 9 } });
    expect(hasBody(dynamic)).toBe(true);
    expect(setLinearVelocity(dynamic, { x: 2, y: 0, z: 0 })).toBe(true);
    expect(getLinearVelocity(dynamic)).toEqual({ x: 2, y: 0, z: 0 });

    const kinematic = handle.engine.createEntity();
    createBody(kinematic, { kind: "kinematic" });
    expect(setKinematicPosition(kinematic, { x: 4, y: 5, z: 6 })).toBe(true);
  });
});
