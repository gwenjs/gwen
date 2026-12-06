/**
 * A physics3d bridge that lacks a collider export throws a `TypeError` that names the export.
 * The plugin never answers `false` and never falls back to the local JS path. No real build
 * lacks one of these exports (the golden lists all of them), so each row hands the plugin
 * sub-modules a `partialBridge` fake that lists the exports the path needs and not the one
 * under test. The present side stays covered by `wasm-backend.test.ts` (collider groups),
 * `wasm-errors.test.ts` and the real-WASM collider files.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEntityId } from "@gwenjs/core";
import type { EntityId } from "@gwenjs/core";
import { engineContext } from "@gwenjs/core/internal";

import { buildLayerRegistry, normalizePhysics3DConfig } from "../src/config";
import type { Physics3DBridgeRuntime, Physics3DWasmBridge } from "../src/plugin/bridge";
import {
  createAddCollider,
  createAddCompoundCollider,
  createBulkSpawnStaticBoxes,
  createRebuildMeshCollider,
  createRemoveCollider,
} from "../src/plugin/collider-management";
import { _bvhWorkerCallbacks } from "../src/plugin/bvh";
import { createPluginContext, type PluginContext } from "../src/plugin/plugin-context";
import type { Physics3DBodyHandle } from "../src/types";
import { fakeEngine } from "./support/fake-engine";
import { partialBridge } from "./support/partial-bridge";

const SLOT = 5;
const ENTITY: EntityId = createEntityId(SLOT, 0);
const TRIANGLES = 500;

/**
 * A wasm-mode context with one body owned by `ENTITY`, whose bridge has only `exports`
 * (none by default).
 */
function makeWorld(exports?: Partial<Physics3DWasmBridge>): PluginContext {
  const bridge = partialBridge(exports ?? {});
  const cfg = normalizePhysics3DConfig({});
  const serviceEngine = fakeEngine({ disposables: { closed: false, add: () => undefined } });
  const ctx = createPluginContext(cfg, buildLayerRegistry(cfg.layers), serviceEngine);
  const memory = new WebAssembly.Memory({ initial: 1 });
  const runtime: Physics3DBridgeRuntime = {
    variant: "physics3d",
    getPhysicsBridge: () => bridge,
    getLinearMemory: () => memory,
    allocSharedBuffer: () => 0,
    freeSharedBuffer: () => undefined,
    getEntityGeneration: () => 0,
  };
  ctx.backendMode = "wasm";
  ctx.wasmBridge = bridge;
  ctx.bridgeRuntime = runtime;
  const handle: Physics3DBodyHandle = {
    bodyId: ctx.nextBodyId++,
    entityId: ENTITY,
    kind: "dynamic",
    mass: 1,
    linearDamping: 0,
    angularDamping: 0,
  };
  ctx.bodyByEntity.set(SLOT, handle);
  return ctx;
}

/** What `call` throws, or `undefined` when it returns. */
function thrownBy(call: () => unknown): unknown {
  try {
    call();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

/** The number of colliders the TypeScript registry holds for `SLOT`. */
function registered(ctx: PluginContext): number {
  return ctx.localColliders.get(SLOT)?.length ?? 0;
}

/**
 * Install an engine that records the entities a bulk spawn creates.
 * Returns how many of them are still alive.
 */
function armBulk(ctx: PluginContext): () => number {
  const live = new Set<EntityId>();
  let next = 1;
  ctx._engine = fakeEngine({
    createEntity(): EntityId {
      const id = createEntityId(next, 0);
      next += 1;
      live.add(id);
      return id;
    },
    destroyEntity(id: EntityId): void {
      live.delete(id);
    },
  });
  return () => live.size;
}

const BOX = { type: "box", halfX: 1, halfY: 1, halfZ: 1 } as const;

/** Mesh vertices `addCollider` stores. A rejected rebuild must keep this reference. */
const REBUILD_VERTICES = new Float32Array(9);

type Row = {
  label: string;
  exportName: string;
  run: (ctx: PluginContext) => unknown;
  /** Exports the row needs besides the one it leaves out. */
  exports?: Partial<Physics3DWasmBridge>;
  /** Colliders left on `SLOT`. Omitted means none. */
  left?: number;
  /** Registry effect when the collider count cannot show it. Replaces `left`. */
  check?: (ctx: PluginContext) => void;
  /** When set, the row creates entities and the test reads how many remain. */
  arm?: (ctx: PluginContext) => () => number;
};

const rows: Row[] = [
  {
    label: "addCollider box",
    exportName: "physics3d_add_box_collider",
    run: (ctx) => createAddCollider(ctx)(ENTITY, { shape: BOX }),
  },
  {
    label: "addCollider sphere",
    exportName: "physics3d_add_sphere_collider",
    run: (ctx) => createAddCollider(ctx)(ENTITY, { shape: { type: "sphere", radius: 1 } }),
  },
  {
    label: "addCollider capsule",
    exportName: "physics3d_add_capsule_collider",
    run: (ctx) =>
      createAddCollider(ctx)(ENTITY, { shape: { type: "capsule", radius: 1, halfHeight: 1 } }),
  },
  {
    label: "addCollider heightfield",
    exportName: "physics3d_add_heightfield_collider",
    run: (ctx) =>
      createAddCollider(ctx)(ENTITY, {
        shape: { type: "heightfield", heights: new Float32Array(4), rows: 2, cols: 2 },
      }),
  },
  {
    label: "addCollider mesh",
    exportName: "physics3d_add_mesh_collider",
    run: (ctx) =>
      createAddCollider(ctx)(ENTITY, {
        shape: { type: "mesh", vertices: new Float32Array(9), indices: new Uint32Array(3) },
      }),
  },
  {
    label: "addCollider convex",
    exportName: "physics3d_add_convex_collider",
    run: (ctx) =>
      createAddCollider(ctx)(ENTITY, { shape: { type: "convex", vertices: new Float32Array(12) } }),
  },
  {
    label: "removeCollider",
    exportName: "physics3d_remove_collider",
    exports: { physics3d_add_box_collider: () => true },
    left: 1,
    run: (ctx) => {
      createAddCollider(ctx)(ENTITY, { shape: BOX, colliderId: 1 });
      return createRemoveCollider(ctx)(ENTITY, 1);
    },
  },
  {
    label: "rebuildMeshCollider",
    exportName: "physics3d_rebuild_mesh_collider",
    exports: { physics3d_add_mesh_collider: () => true },
    run: (ctx) => {
      createAddCollider(ctx)(ENTITY, {
        shape: { type: "mesh", vertices: REBUILD_VERTICES, indices: new Uint32Array(3) },
        colliderId: 1,
      });
      return createRebuildMeshCollider(ctx)(
        ENTITY,
        1,
        new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
        new Uint32Array([0, 1, 2]),
      );
    },
    check: (ctx) => {
      const shape = ctx.localColliders.get(SLOT)?.[0]?.shape;
      expect(shape && shape.type === "mesh" ? shape.vertices : undefined).toBe(REBUILD_VERTICES);
    },
  },
  {
    label: "bulkSpawnStaticBoxes",
    exportName: "physics3d_bulk_spawn_static_boxes",
    arm: armBulk,
    run: (ctx) =>
      createBulkSpawnStaticBoxes(ctx)({
        positions: new Float32Array([0, 0, 0, 2, 0, 0]),
        halfExtents: new Float32Array([1, 1, 1]),
      }),
  },
  {
    label: "addCompoundCollider",
    exportName: "physics3d_add_compound_collider",
    exports: {
      physics3d_add_box_collider: () => true,
      physics3d_add_sphere_collider: () => true,
    },
    run: (ctx) =>
      createAddCompoundCollider(ctx)(ENTITY, {
        shapes: [BOX, { type: "sphere", radius: 1 }],
      }),
  },
];

beforeEach(() => {
  engineContext.set(fakeEngine({ disposables: { closed: false, add: () => undefined } }), true);
});

afterEach(() => {
  engineContext.unset();
});

describe("a bridge that lacks a collider export", () => {
  it.each(rows)(
    "$label throws a TypeError that names the export, never answers false or falls back",
    ({ exportName, run, exports, left, arm, check }) => {
      const ctx = makeWorld(exports);
      const alive = arm?.(ctx);

      const thrown = thrownBy(() => run(ctx));

      expect(thrown).toBeInstanceOf(TypeError);
      expect(thrown).toHaveProperty("message", expect.stringContaining(exportName));
      if (alive) {
        expect(alive()).toBe(0);
        expect(ctx.bodyByEntity.size).toBe(1);
      } else if (check) {
        check(ctx);
      } else {
        expect(registered(ctx)).toBe(left ?? 0);
      }
    },
  );
});

/** A fake worker whose `postMessage` answers every job with four bytes of BVH. */
class StandInWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;

  postMessage(message: { id: number }): void {
    queueMicrotask(() => {
      this.onmessage?.({ data: { id: message.id, bvhBytes: new Uint8Array(4), error: null } });
    });
  }
}

type AsyncRow = {
  label: string;
  run: (ctx: PluginContext) => unknown;
};

const asyncRows: AsyncRow[] = [
  {
    label: "addCollider mesh with a baked BVH url",
    run: (ctx) =>
      createAddCollider(ctx)(ENTITY, {
        shape: { type: "mesh", vertices: new Float32Array(9), indices: new Uint32Array(3) },
        __bvhUrl: "/bvh/absent-export.bin",
        colliderId: 7,
      }),
  },
  {
    label: "addCollider mesh built by the BVH worker",
    run: (ctx) =>
      createAddCollider(ctx)(ENTITY, {
        shape: {
          type: "mesh",
          vertices: new Float32Array(TRIANGLES * 9),
          indices: new Uint32Array(TRIANGLES * 3),
        },
        colliderId: 7,
      }),
  },
];

describe("a bridge that lacks the BVH collider export", () => {
  let originalWorker: PropertyDescriptor | undefined;
  let originalFetch: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
    originalFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
    Object.defineProperty(globalThis, "Worker", {
      value: StandInWorker,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "fetch", {
      value: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    for (const pending of _bvhWorkerCallbacks.values()) clearTimeout(pending.timeoutId);
    _bvhWorkerCallbacks.clear();
    if (originalWorker) Object.defineProperty(globalThis, "Worker", originalWorker);
    else Reflect.deleteProperty(globalThis, "Worker");
    if (originalFetch) Object.defineProperty(globalThis, "fetch", originalFetch);
    else Reflect.deleteProperty(globalThis, "fetch");
  });

  it.each(asyncRows)(
    "$label rejects ready with a TypeError that names the export, never a BVH_LOAD_FAILED",
    async ({ run }) => {
      const ctx = makeWorld();

      expect(run(ctx)).toBe(true);
      const ready = ctx._pendingBvhLoads.get(7)?.ready;

      await expect(ready).rejects.toBeInstanceOf(TypeError);
      await expect(ready).rejects.toHaveProperty(
        "message",
        expect.stringContaining("physics3d_load_bvh_collider"),
      );
    },
  );
});
