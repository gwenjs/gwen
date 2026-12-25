import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { GwenError } from "@gwenjs/schema";
import { GwenWasmError } from "#gwen/core";
import { PhysicsStaleEntityError } from "@gwenjs/physics-core";
import type { PreloadedBvhHandle } from "../../src/index.js";
import { createPhysics3DRig, type Physics3DRig } from "./g4-rig";
import { nextColliderId } from "../../src/composables/collider-id.js";
import { useMeshCollider } from "../../src/composables/use-mesh-collider.js";

let rig: Physics3DRig;

beforeEach(async () => {
  rig = await createPhysics3DRig();
});

afterEach(async () => {
  await rig.dispose();
});

/** The collider options (second argument) of recorded addCollider call `n`. */
function added(n: number) {
  const call = rig.calls.addCollider[n];
  if (call === undefined) throw new Error(`expected addCollider call ${n}`);
  return call.args[1];
}

/** The recorded rebuildMeshCollider call `n`. Throws when there was none. */
function rebuilt(n: number) {
  const call = rig.calls.rebuildMeshCollider[n];
  if (call === undefined) throw new Error(`expected a rebuildMeshCollider call ${n}`);
  return call;
}

/** The options argument (fifth) of the last rebuildMeshCollider call. Throws when there was none. */
function lastRebuildOptions(): unknown {
  return rebuilt(rig.calls.rebuildMeshCollider.length - 1).args[4];
}

/** The error a call throws, or `undefined` when it returns. */
function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

describe("useMeshCollider", () => {
  const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2]);

  // ─── addCollider forwarding ───────────────────────────────────────────────
  it("calls addCollider with shape.type === mesh", async () => {
    await rig.inActor(() => useMeshCollider({ vertices, indices }));
    expect(added(0).shape.type).toBe("mesh");
  });

  it("vertices are forwarded as the same reference", async () => {
    await rig.inActor(() => useMeshCollider({ vertices, indices }));
    const shape = added(0).shape;
    if (shape.type !== "mesh") throw new Error("expected a mesh shape");
    expect(shape.vertices).toBe(vertices);
  });

  it("indices are forwarded as the same reference", async () => {
    await rig.inActor(() => useMeshCollider({ vertices, indices }));
    const shape = added(0).shape;
    if (shape.type !== "mesh") throw new Error("expected a mesh shape");
    expect(shape.indices).toBe(indices);
  });

  it("passes isSensor to addCollider", async () => {
    await rig.inActor(() => useMeshCollider({ vertices, indices, isSensor: true }));
    expect(added(0)).toMatchObject({ isSensor: true });
  });

  it("passes layer and mask to addCollider", async () => {
    await rig.inActor(() => {
      useMeshCollider({ vertices, indices, layer: 2, mask: 1 });
      useMeshCollider({ vertices, indices });
    });
    expect(added(0)).toMatchObject({ layer: 2, mask: 1 });
    expect(added(1)).not.toHaveProperty("layer");
    expect(added(1)).not.toHaveProperty("mask");
  });

  it("accepts a layer name, an array and layer 0", async () => {
    await rig.dispose();
    rig = await createPhysics3DRig({ layers: { player: 0, a: 1 } });
    await rig.inActor(() => {
      useMeshCollider({ vertices, indices, layer: "player", mask: ["a", 4] });
      useMeshCollider({ vertices, indices, layer: 0, mask: [] });
    });
    expect(added(0)).toMatchObject({ layer: "player", mask: ["a", 4] });
    expect(added(1)).toMatchObject({ layer: 0, mask: [] });
  });

  it("passes friction, restitution and material to addCollider, an explicit 0 included, and leaves them out when omitted", async () => {
    await rig.inActor(() => {
      useMeshCollider({ vertices, indices, friction: 0.8, restitution: 0.7, material: "rubber" });
      useMeshCollider({ vertices, indices, friction: 0, restitution: 0 });
      useMeshCollider({ vertices, indices });
    });
    expect(added(0)).toMatchObject({ friction: 0.8, restitution: 0.7, material: "rubber" });
    expect(added(1)).toMatchObject({ friction: 0, restitution: 0 });
    expect(added(2)).not.toHaveProperty("friction");
    expect(added(2)).not.toHaveProperty("restitution");
    expect(added(2)).not.toHaveProperty("material");
  });

  it("rebuild keeps the layer and mask", async () => {
    const { entity, result: handle } = await rig.inActor(() =>
      useMeshCollider({ vertices, indices, layer: 2, mask: 1 }),
    );
    await handle.rebuild(vertices, indices);
    const args = rebuilt(0).args;
    expect(args.slice(0, 4)).toEqual([entity, handle.colliderId, vertices, indices]);
    expect(args[4]).toMatchObject({ layer: 2, mask: 1 });
  });

  it("rebuild keeps the material, friction and restitution", async () => {
    const {
      result: { handle, bare },
    } = await rig.inActor(() => ({
      handle: useMeshCollider({
        vertices,
        indices,
        material: "rubber",
        friction: 0,
        restitution: 0.7,
      }),
      bare: useMeshCollider({ vertices, indices }),
    }));
    await handle.rebuild(vertices, indices);
    expect(rebuilt(0).args.slice(0, 4)).toEqual([
      rebuilt(0).args[0],
      handle.colliderId,
      vertices,
      indices,
    ]);
    expect(rebuilt(0).args[4]).toMatchObject({
      material: "rubber",
      friction: 0,
      restitution: 0.7,
    });
    await bare.rebuild(vertices, indices);
    expect(rebuilt(1).args[1]).toBe(bare.colliderId);
    const passed = lastRebuildOptions();
    expect(passed).not.toHaveProperty("material");
    expect(passed).not.toHaveProperty("friction");
    expect(passed).not.toHaveProperty("restitution");
  });

  it("rebuild keeps the offsets", async () => {
    const {
      result: { handle, bare },
    } = await rig.inActor(() => ({
      handle: useMeshCollider({ vertices, indices, offsetX: 1.5, offsetY: 0, offsetZ: -2.5 }),
      bare: useMeshCollider({ vertices, indices }),
    }));
    await handle.rebuild(vertices, indices);
    expect(rebuilt(0).args.slice(0, 4)).toEqual([
      rebuilt(0).args[0],
      handle.colliderId,
      vertices,
      indices,
    ]);
    expect(rebuilt(0).args[4]).toMatchObject({ offsetX: 1.5, offsetY: 0, offsetZ: -2.5 });
    await bare.rebuild(vertices, indices);
    const passed = lastRebuildOptions();
    expect(passed).not.toHaveProperty("offsetX");
    expect(passed).not.toHaveProperty("offsetY");
    expect(passed).not.toHaveProperty("offsetZ");
  });

  // ─── handle shape ─────────────────────────────────────────────────────────
  it("handle.colliderId is a number", async () => {
    const { result: handle } = await rig.inActor(() => useMeshCollider({ vertices, indices }));
    expect(typeof handle.colliderId).toBe("number");
  });

  it('handle.status is "active" after successful addCollider', async () => {
    const { result: handle } = await rig.inActor(() => useMeshCollider({ vertices, indices }));
    expect(handle.status).toBe("active");
  });

  it("handle.ready resolves for a successful collider", async () => {
    const { result: handle } = await rig.inActor(() => useMeshCollider({ vertices, indices }));
    await expect(handle.ready).resolves.toBeUndefined();
  });

  it("handle.abort() does not throw", async () => {
    const { result: handle } = await rig.inActor(() => useMeshCollider({ vertices, indices }));
    expect(() => handle.abort()).not.toThrow();
  });

  // ─── remove ───────────────────────────────────────────────────────────────
  it("handle.remove() calls removeCollider with the correct colliderId", async () => {
    const { entity, result: handle } = await rig.inActor(() =>
      useMeshCollider({ vertices, indices }),
    );
    const cid = handle.colliderId;
    handle.remove();
    expect(rig.calls.removeCollider.map((call) => call.args)).toEqual([[entity, cid]]);
  });

  // ─── rebuild ──────────────────────────────────────────────────────────────
  it("handle.rebuild() calls rebuildMeshCollider with new geometry", async () => {
    const { entity, result: handle } = await rig.inActor(() =>
      useMeshCollider({ vertices, indices }),
    );
    const newVerts = new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]);
    const newIdxs = new Uint32Array([0, 1, 2]);

    await handle.rebuild(newVerts, newIdxs);

    const args = rebuilt(0).args;
    expect(args.slice(0, 4)).toEqual([entity, handle.colliderId, newVerts, newIdxs]);
    expect(args[4]).toBeDefined();
  });

  it("handle.rebuild() resolves when rebuildMeshCollider returns true", async () => {
    const { result: handle } = await rig.inActor(() => useMeshCollider({ vertices, indices }));
    await expect(handle.rebuild(vertices, indices)).resolves.toBeUndefined();
    expect(rebuilt(0).result).toBe(true);
  });

  it('handle.status is "active" after successful rebuild', async () => {
    const { result: handle } = await rig.inActor(() => useMeshCollider({ vertices, indices }));
    await handle.rebuild(vertices, indices);
    expect(handle.status).toBe("active");
  });

  it('handle.rebuild() throws and sets status "error" when rebuildMeshCollider returns false', async () => {
    // An entity with no body: the service answers false to a rebuild.
    const { entity, result: handle } = await rig.inActor(
      () => useMeshCollider({ vertices, indices }),
      {
        body: false,
      },
    );
    await expect(handle.rebuild(vertices, indices)).rejects.toThrow(
      `[useMeshCollider()] Mesh collider rebuild failed for entity ${String(entity)}, collider ${handle.colliderId}.`,
    );
    expect(rebuilt(0).result).toBe(false);
    expect(handle.status).toBe("error");
  });

  it("maps a typed WASM rejection to MESH_REBUILD_FAILED and keeps it as the cause", async () => {
    const { result: handle } = await rig.inActor(() => useMeshCollider({ vertices, indices }));
    // An index past the last vertex: the Rust rebuild export rejects with a typed error.
    const outOfRange = new Uint32Array([0, 1, 9]);

    let caught: unknown;
    try {
      await handle.rebuild(vertices, outOfRange);
    } catch (err: unknown) {
      caught = err;
    }

    const rejected = rebuilt(0).error;
    expect(rejected).toBeInstanceOf(GwenWasmError);
    if (!(rejected instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
    expect(rejected.exportName).toBe("physics3d_rebuild_mesh_collider");
    expect(rejected.code).toBe("PHYSICS3D:INVALID_SHAPE");
    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
    expect(caught.code).toBe("PHYSICS3D:MESH_REBUILD_FAILED");
    expect(caught.composable).toBe("useMeshCollider");
    expect(caught.cause).toBe(rejected);
    expect(caught.message.split("\n")[0]).toBe("[useMeshCollider()] Mesh collider rebuild failed.");
    expect(caught.message).not.toContain("physics3d_rebuild_mesh_collider");
    expect(handle.status).toBe("error");
  });

  it("lets an error that is not a WASM rejection pass through unchanged", async () => {
    const { entity, result: handle } = await rig.inActor(() =>
      useMeshCollider({ vertices, indices }),
    );
    // A destroyed entity: the service throws its stale-entity error, which is no WASM rejection.
    rig.engine.destroyEntity(entity);

    let caught: unknown;
    try {
      await handle.rebuild(vertices, indices);
    } catch (err: unknown) {
      caught = err;
    }

    const stale = rebuilt(0).error;
    expect(stale).toBeInstanceOf(PhysicsStaleEntityError);
    expect(caught).toBe(stale);
    expect(handle.status).toBe("error");
  });
});

describe("useMeshCollider glb path left in the source", () => {
  it("throws PHYSICS3D:INVALID_SHAPE naming the path, before any collider call", async () => {
    const { result: caught } = await rig.inActor(() => thrownBy(() => useMeshCollider("./a.glb")));

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
    expect(caught.code).toBe("PHYSICS3D:INVALID_SHAPE");
    expect(caught.composable).toBe("useMeshCollider");
    expect(caught.message.split("\n")[0]).toContain('"./a.glb"');
    expect(rig.calls.addCollider).toHaveLength(0);
  });

  it("throws the same error for a ../ path with options", async () => {
    const { result: caught } = await rig.inActor(() =>
      thrownBy(() => useMeshCollider("../maps/b.glb", { friction: 2 })),
    );

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
    expect(caught.code).toBe("PHYSICS3D:INVALID_SHAPE");
    expect(caught.message.split("\n")[0]).toContain('"../maps/b.glb"');
    expect(rig.calls.addCollider).toHaveLength(0);
  });

  it("the guard hint names vite.bvhPrebake in dev and is absent in prod", async () => {
    const { result: caught } = await rig.inActor(() => thrownBy(() => useMeshCollider("./a.glb")));

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
    if (__GWEN_DEV__) {
      expect(caught.hint).toContain("bvhPrebake");
    } else {
      expect(caught.hint).toBeUndefined();
    }
  });

  it("throws INVALID_SHAPE before usePhysics3D, the entity lookup and the collider id run", async () => {
    // No physics3d plugin: a guard placed after usePhysics3D() would throw GwenPluginNotFoundError.
    const bare = await createEngine();
    let withoutPlugin: unknown;
    try {
      withoutPlugin = bare.run(() => thrownBy(() => useMeshCollider("./a.glb")));
    } finally {
      await bare.stop();
    }
    expect(withoutPlugin).toBeInstanceOf(GwenError);
    if (!(withoutPlugin instanceof GwenError)) throw new Error("expected GwenError");
    expect(withoutPlugin.code).toBe("PHYSICS3D:INVALID_SHAPE");

    // The plugin, no actor: a guard placed after useEntityId() would throw the outside-actor error.
    const outsideActor = rig.engine.run(() => thrownBy(() => useMeshCollider("./a.glb")));
    expect(outsideActor).toBeInstanceOf(GwenError);
    if (!(outsideActor instanceof GwenError)) throw new Error("expected GwenError");
    expect(outsideActor.code).toBe("PHYSICS3D:INVALID_SHAPE");

    // The plugin and an actor: a guard placed after nextColliderId() would burn the first id.
    const { result: inActor } = await rig.inActor(() => thrownBy(() => useMeshCollider("./a.glb")));
    expect(inActor).toBeInstanceOf(GwenError);
    if (!(inActor instanceof GwenError)) throw new Error("expected GwenError");
    expect(inActor.code).toBe("PHYSICS3D:INVALID_SHAPE");
    expect(rig.engine.run(() => nextColliderId())).toBe(65536);
  });
});

describe("useMeshCollider with a preloaded handle", () => {
  const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2]);

  /** A handle as `preloadMeshCollider(url)` returns it once the file is in memory. */
  function preloaded(url: string): PreloadedBvhHandle {
    return { status: "ready", url, ready: Promise.resolve() };
  }

  it("forwards the handle url and every option to addCollider", async () => {
    await rig.inActor(() =>
      useMeshCollider(preloaded("/bvh/z.bin"), {
        friction: 2,
        restitution: 0.3,
        material: "ice",
        isSensor: true,
        layer: 4,
        mask: 2,
        offsetX: 1,
        offsetY: 2,
        offsetZ: 3,
      }),
    );

    expect(added(0)).toMatchObject({
      __bvhUrl: "/bvh/z.bin",
      friction: 2,
      restitution: 0.3,
      material: "ice",
      isSensor: true,
      layer: 4,
      mask: 2,
      offsetX: 1,
      offsetY: 2,
      offsetZ: 3,
    });
  });

  it("keeps an explicit 0 and sends only the url for an empty options object", async () => {
    await rig.inActor(() => {
      useMeshCollider(preloaded("/bvh/z.bin"), { friction: 0, restitution: 0 });
      useMeshCollider(preloaded("/bvh/z.bin"), {});
    });

    expect(added(0)).toMatchObject({ __bvhUrl: "/bvh/z.bin", friction: 0, restitution: 0 });
    const empty = added(1);
    expect(typeof empty === "object" && empty !== null ? Object.keys(empty).sort() : []).toEqual([
      "__bvhUrl",
      "colliderId",
      "shape",
    ]);
  });

  it("the same handle used twice keeps each call's own options", async () => {
    const handle = preloaded("/bvh/twice.bin");

    const {
      result: { first, second },
    } = await rig.inActor(() => ({
      first: useMeshCollider(handle, { friction: 1 }),
      second: useMeshCollider(handle, { friction: 3 }),
    }));

    expect(rig.calls.addCollider).toHaveLength(2);
    expect(added(0)).toMatchObject({ __bvhUrl: "/bvh/twice.bin", friction: 1, colliderId: 65536 });
    expect(added(1)).toMatchObject({ __bvhUrl: "/bvh/twice.bin", friction: 3, colliderId: 65537 });
    expect(second.colliderId).not.toBe(first.colliderId);
  });

  it("rebuild keeps the options given with the handle", async () => {
    const { result: mesh } = await rig.inActor(() =>
      useMeshCollider(preloaded("/bvh/z.bin"), {
        friction: 2,
        material: "ice",
        offsetY: 1,
      }),
    );

    await mesh.rebuild(vertices, indices);

    expect(lastRebuildOptions()).toEqual({ friction: 2, material: "ice", offsetY: 1 });
  });
});
