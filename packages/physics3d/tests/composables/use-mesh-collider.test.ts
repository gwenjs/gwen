import { vi, describe, it, expect, beforeEach } from "vitest";
import type { Physics3DBodyHandle } from "../../src/types.js";
import type { PreloadedBvhHandle } from "../../src/index.js";

vi.mock("@gwenjs/core/internal", () => ({
  _getActorEntityId: vi.fn(() => 1n),
}));

vi.mock("../../src/composables/collider-id.js", () => ({
  nextColliderId: vi.fn(() => 1),
}));

const mockBodyHandle: Physics3DBodyHandle = {
  bodyId: 1,
  entityId: 0,
  kind: "fixed",
  mass: 1,
  linearDamping: 0,
  angularDamping: 0,
};

const mockPhysics3D = {
  createBody: vi.fn(() => mockBodyHandle),
  removeBody: vi.fn(() => true),
  applyImpulse: vi.fn(() => true),
  applyAngularImpulse: vi.fn(() => true),
  applyTorque: vi.fn(() => true),
  setLinearVelocity: vi.fn(() => true),
  getLinearVelocity: vi.fn(() => ({ x: 1, y: 2, z: 3 })),
  getAngularVelocity: vi.fn(() => ({ x: 0.1, y: 0.2, z: 0.3 })),
  addCollider: vi.fn(() => true),
  removeCollider: vi.fn(() => true),
  rebuildMeshCollider: vi.fn(() => true),
  _getBvhLoadState: vi.fn(() => null),
};

vi.mock("../../src/composables.js", () => ({
  usePhysics3D: vi.fn(() => mockPhysics3D),
}));

import { GwenError } from "@gwenjs/schema";
import { _getActorEntityId } from "@gwenjs/core/internal";
import { GwenPluginNotFoundError, GwenWasmError } from "../../../core/src/engine/engine-errors.ts";
import { usePhysics3D } from "../../src/composables.js";
import { nextColliderId } from "../../src/composables/collider-id.js";
import { useMeshCollider } from "../../src/composables/use-mesh-collider.js";

/** The options argument (fifth) of the last rebuildMeshCollider call. Throws when there was none. */
function lastRebuildOptions(): unknown {
  const call = mockPhysics3D.rebuildMeshCollider.mock.lastCall;
  if (call === undefined) throw new Error("expected a rebuildMeshCollider call");
  return Reflect.get(call, 4);
}

describe("useMeshCollider", () => {
  const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2]);

  beforeEach(() => {
    vi.clearAllMocks();
    mockPhysics3D.addCollider.mockReturnValue(true);
    mockPhysics3D.removeCollider.mockReturnValue(true);
    mockPhysics3D.rebuildMeshCollider.mockReturnValue(true);
    mockPhysics3D._getBvhLoadState.mockReturnValue(null);
  });

  // ─── addCollider forwarding ───────────────────────────────────────────────
  it("calls addCollider with shape.type === mesh", () => {
    useMeshCollider({ vertices, indices });
    const call = mockPhysics3D.addCollider.mock.calls[0][1];
    expect(call.shape.type).toBe("mesh");
  });

  it("vertices are forwarded as the same reference", () => {
    useMeshCollider({ vertices, indices });
    const call = mockPhysics3D.addCollider.mock.calls[0][1];
    expect(call.shape.vertices).toBe(vertices);
  });

  it("indices are forwarded as the same reference", () => {
    useMeshCollider({ vertices, indices });
    const call = mockPhysics3D.addCollider.mock.calls[0][1];
    expect(call.shape.indices).toBe(indices);
  });

  it("passes isSensor to addCollider", () => {
    useMeshCollider({ vertices, indices, isSensor: true });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ isSensor: true }),
    );
  });

  it("passes layer and mask to addCollider", () => {
    useMeshCollider({ vertices, indices, layer: 2, mask: 1 });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ layer: 2, mask: 1 }),
    );
    mockPhysics3D.addCollider.mockClear();
    useMeshCollider({ vertices, indices });
    const passed = mockPhysics3D.addCollider.mock.calls[0][1];
    expect(passed).not.toHaveProperty("layer");
    expect(passed).not.toHaveProperty("mask");
  });

  it("accepts a layer name, an array and layer 0", () => {
    useMeshCollider({ vertices, indices, layer: "player", mask: ["a", 4] });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ layer: "player", mask: ["a", 4] }),
    );
    mockPhysics3D.addCollider.mockClear();
    useMeshCollider({ vertices, indices, layer: 0, mask: [] });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ layer: 0, mask: [] }),
    );
  });

  it("passes friction, restitution and material to addCollider, an explicit 0 included, and leaves them out when omitted", () => {
    useMeshCollider({ vertices, indices, friction: 0.8, restitution: 0.7, material: "rubber" });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ friction: 0.8, restitution: 0.7, material: "rubber" }),
    );
    mockPhysics3D.addCollider.mockClear();
    useMeshCollider({ vertices, indices, friction: 0, restitution: 0 });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ friction: 0, restitution: 0 }),
    );
    mockPhysics3D.addCollider.mockClear();
    useMeshCollider({ vertices, indices });
    const passed = mockPhysics3D.addCollider.mock.calls[0][1];
    expect(passed).not.toHaveProperty("friction");
    expect(passed).not.toHaveProperty("restitution");
    expect(passed).not.toHaveProperty("material");
  });

  it("rebuild keeps the layer and mask", async () => {
    const handle = useMeshCollider({ vertices, indices, layer: 2, mask: 1 });
    await handle.rebuild(vertices, indices);
    expect(mockPhysics3D.rebuildMeshCollider).toHaveBeenCalledWith(
      1n,
      handle.colliderId,
      vertices,
      indices,
      expect.objectContaining({ layer: 2, mask: 1 }),
    );
  });

  it("rebuild keeps the material, friction and restitution", async () => {
    const handle = useMeshCollider({
      vertices,
      indices,
      material: "rubber",
      friction: 0,
      restitution: 0.7,
    });
    await handle.rebuild(vertices, indices);
    expect(mockPhysics3D.rebuildMeshCollider).toHaveBeenCalledWith(
      1n,
      handle.colliderId,
      vertices,
      indices,
      expect.objectContaining({ material: "rubber", friction: 0, restitution: 0.7 }),
    );
    mockPhysics3D.rebuildMeshCollider.mockClear();
    const bare = useMeshCollider({ vertices, indices });
    await bare.rebuild(vertices, indices);
    const passed = lastRebuildOptions();
    expect(passed).not.toHaveProperty("material");
    expect(passed).not.toHaveProperty("friction");
    expect(passed).not.toHaveProperty("restitution");
  });

  it("rebuild keeps the offsets", async () => {
    const handle = useMeshCollider({ vertices, indices, offsetX: 1.5, offsetY: 0, offsetZ: -2.5 });
    await handle.rebuild(vertices, indices);
    expect(mockPhysics3D.rebuildMeshCollider).toHaveBeenCalledWith(
      1n,
      handle.colliderId,
      vertices,
      indices,
      expect.objectContaining({ offsetX: 1.5, offsetY: 0, offsetZ: -2.5 }),
    );
    mockPhysics3D.rebuildMeshCollider.mockClear();
    const bare = useMeshCollider({ vertices, indices });
    await bare.rebuild(vertices, indices);
    const passed = lastRebuildOptions();
    expect(passed).not.toHaveProperty("offsetX");
    expect(passed).not.toHaveProperty("offsetY");
    expect(passed).not.toHaveProperty("offsetZ");
  });

  // ─── handle shape ─────────────────────────────────────────────────────────
  it("handle.colliderId is a number", () => {
    const handle = useMeshCollider({ vertices, indices });
    expect(typeof handle.colliderId).toBe("number");
  });

  it('handle.status is "active" after successful addCollider', () => {
    const handle = useMeshCollider({ vertices, indices });
    expect(handle.status).toBe("active");
  });

  it("handle.ready resolves for a successful collider", async () => {
    const handle = useMeshCollider({ vertices, indices });
    await expect(handle.ready).resolves.toBeUndefined();
  });

  it("handle.abort() does not throw", () => {
    const handle = useMeshCollider({ vertices, indices });
    expect(() => handle.abort()).not.toThrow();
  });

  // ─── remove ───────────────────────────────────────────────────────────────
  it("handle.remove() calls removeCollider with the correct colliderId", () => {
    const handle = useMeshCollider({ vertices, indices });
    const cid = handle.colliderId;
    handle.remove();
    expect(mockPhysics3D.removeCollider).toHaveBeenCalledWith(1n, cid);
  });

  // ─── rebuild ──────────────────────────────────────────────────────────────
  it("handle.rebuild() calls rebuildMeshCollider with new geometry", async () => {
    const handle = useMeshCollider({ vertices, indices });
    const newVerts = new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]);
    const newIdxs = new Uint32Array([0, 1, 2]);

    await handle.rebuild(newVerts, newIdxs);

    expect(mockPhysics3D.rebuildMeshCollider).toHaveBeenCalledWith(
      1n,
      handle.colliderId,
      newVerts,
      newIdxs,
      expect.objectContaining({}),
    );
  });

  it("handle.rebuild() resolves when rebuildMeshCollider returns true", async () => {
    const handle = useMeshCollider({ vertices, indices });
    await expect(handle.rebuild(vertices, indices)).resolves.toBeUndefined();
  });

  it('handle.status is "active" after successful rebuild', async () => {
    const handle = useMeshCollider({ vertices, indices });
    await handle.rebuild(vertices, indices);
    expect(handle.status).toBe("active");
  });

  it('handle.rebuild() throws and sets status "error" when rebuildMeshCollider returns false', async () => {
    mockPhysics3D.rebuildMeshCollider.mockReturnValueOnce(false);
    const handle = useMeshCollider({ vertices, indices });
    await expect(handle.rebuild(vertices, indices)).rejects.toThrow(
      "[useMeshCollider()] Mesh collider rebuild failed for entity 1, collider 1.",
    );
    expect(handle.status).toBe("error");
  });

  it("maps a typed WASM rejection to MESH_REBUILD_FAILED and keeps it as the cause", async () => {
    const cause = new Error("no collider 1 registered for slot 1");
    const rejected = new GwenWasmError<"PHYSICS3D:COLLIDER_NOT_FOUND">(
      "PHYSICS3D:COLLIDER_NOT_FOUND",
      "no collider 1 registered for slot 1",
      "physics3d_rebuild_mesh_collider",
      cause,
    );
    mockPhysics3D.rebuildMeshCollider.mockImplementationOnce(() => {
      throw rejected;
    });
    const handle = useMeshCollider({ vertices, indices });

    let caught: unknown;
    try {
      await handle.rebuild(vertices, indices);
    } catch (err: unknown) {
      caught = err;
    }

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
    const stale = new Error("stale entity");
    mockPhysics3D.rebuildMeshCollider.mockImplementationOnce(() => {
      throw stale;
    });
    const handle = useMeshCollider({ vertices, indices });

    await expect(handle.rebuild(vertices, indices)).rejects.toBe(stale);
    expect(handle.status).toBe("error");
  });
});

describe("useMeshCollider glb path left in the source", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPhysics3D._getBvhLoadState.mockReturnValue(null);
  });

  /** The error a call throws, or `undefined` when it returns. */
  function thrownBy(run: () => unknown): unknown {
    try {
      run();
    } catch (err: unknown) {
      return err;
    }
    return undefined;
  }

  it("throws PHYSICS3D:INVALID_SHAPE naming the path, before any collider call", () => {
    const caught = thrownBy(() => useMeshCollider("./a.glb"));

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
    expect(caught.code).toBe("PHYSICS3D:INVALID_SHAPE");
    expect(caught.composable).toBe("useMeshCollider");
    expect(caught.message.split("\n")[0]).toContain('"./a.glb"');
    expect(mockPhysics3D.addCollider).not.toHaveBeenCalled();
  });

  it("throws the same error for a ../ path with options", () => {
    const caught = thrownBy(() => useMeshCollider("../maps/b.glb", { friction: 2 }));

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
    expect(caught.code).toBe("PHYSICS3D:INVALID_SHAPE");
    expect(caught.message.split("\n")[0]).toContain('"../maps/b.glb"');
    expect(mockPhysics3D.addCollider).not.toHaveBeenCalled();
  });

  it("the guard hint names vite.bvhPrebake in dev and is absent in prod", () => {
    const caught = thrownBy(() => useMeshCollider("./a.glb"));

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
    if (__GWEN_DEV__) {
      expect(caught.hint).toContain("bvhPrebake");
    } else {
      expect(caught.hint).toBeUndefined();
    }
  });

  it("throws INVALID_SHAPE before usePhysics3D, the entity lookup and the collider id run", () => {
    const usePhysics = vi.mocked(usePhysics3D);
    const original = usePhysics.getMockImplementation();
    // With no physics3d plugin the lookup throws: only a guard placed first never reaches it.
    usePhysics.mockImplementation(() => {
      throw new GwenPluginNotFoundError({
        pluginName: "@gwenjs/physics3d",
        composable: "usePhysics3D",
      });
    });
    let caught: unknown;
    try {
      caught = thrownBy(() => useMeshCollider("./a.glb"));
    } finally {
      if (original !== undefined) usePhysics.mockImplementation(original);
      else usePhysics.mockReset();
    }

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
    expect(caught.code).toBe("PHYSICS3D:INVALID_SHAPE");
    expect(usePhysics).not.toHaveBeenCalled();
    expect(_getActorEntityId).not.toHaveBeenCalled();
    expect(nextColliderId).not.toHaveBeenCalled();
  });
});

describe("useMeshCollider with a preloaded handle", () => {
  const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2]);

  beforeEach(() => {
    vi.clearAllMocks();
    mockPhysics3D.addCollider.mockReturnValue(true);
    mockPhysics3D.rebuildMeshCollider.mockReturnValue(true);
    mockPhysics3D._getBvhLoadState.mockReturnValue(null);
  });

  /** A handle as `preloadMeshCollider(url)` returns it once the file is in memory. */
  function preloaded(url: string): PreloadedBvhHandle {
    return { status: "ready", url, ready: Promise.resolve() };
  }

  /** The collider (second argument) of addCollider call `n`. */
  function added(n: number): unknown {
    const call = mockPhysics3D.addCollider.mock.calls[n];
    if (call === undefined) throw new Error(`expected addCollider call ${n}`);
    return Reflect.get(call, 1);
  }

  it("forwards the handle url and every option to addCollider", () => {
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
    });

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

  it("keeps an explicit 0 and sends only the url for an empty options object", () => {
    useMeshCollider(preloaded("/bvh/z.bin"), { friction: 0, restitution: 0 });
    useMeshCollider(preloaded("/bvh/z.bin"), {});

    expect(added(0)).toMatchObject({ __bvhUrl: "/bvh/z.bin", friction: 0, restitution: 0 });
    const empty = added(1);
    expect(typeof empty === "object" && empty !== null ? Object.keys(empty).sort() : []).toEqual([
      "__bvhUrl",
      "colliderId",
      "shape",
    ]);
  });

  it("the same handle used twice keeps each call's own options", () => {
    vi.mocked(nextColliderId).mockReturnValueOnce(1).mockReturnValueOnce(2);
    const handle = preloaded("/bvh/twice.bin");

    const first = useMeshCollider(handle, { friction: 1 });
    const second = useMeshCollider(handle, { friction: 3 });

    expect(mockPhysics3D.addCollider).toHaveBeenCalledTimes(2);
    expect(added(0)).toMatchObject({ __bvhUrl: "/bvh/twice.bin", friction: 1, colliderId: 1 });
    expect(added(1)).toMatchObject({ __bvhUrl: "/bvh/twice.bin", friction: 3, colliderId: 2 });
    expect(second.colliderId).not.toBe(first.colliderId);
  });

  it("rebuild keeps the options given with the handle", async () => {
    const mesh = useMeshCollider(preloaded("/bvh/z.bin"), {
      friction: 2,
      material: "ice",
      offsetY: 1,
    });

    await mesh.rebuild(vertices, indices);

    expect(lastRebuildOptions()).toEqual({ friction: 2, material: "ice", offsetY: 1 });
  });
});
