/**
 * A physics3d bridge that lacks a collider export throws a `TypeError` that names the export.
 * The plugin never answers `false` and never falls back to the local JS path. No real build
 * lacks one of these exports (the golden lists all of them), so each row hands the plugin
 * sub-modules a `partialBridge` fake that lists the exports the path needs and not the one
 * under test. The present side stays covered by `wasm-backend.test.ts` (collider groups),
 * `wasm-errors.test.ts` and the real-WASM collider files.
 */
import { describe, expect, it } from "vitest";
import { createEntityId } from "@gwenjs/core";
import type { EntityId } from "@gwenjs/core";

import { buildLayerRegistry, normalizePhysics3DConfig } from "../src/config";
import type { Physics3DBridgeRuntime } from "../src/plugin/bridge";
import { createAddCollider } from "../src/plugin/collider-management";
import { createPluginContext, type PluginContext } from "../src/plugin/plugin-context";
import type { Physics3DBodyHandle } from "../src/types";
import { partialBridge } from "./support/partial-bridge";

const SLOT = 5;
const ENTITY: EntityId = createEntityId(SLOT, 0);

/** A wasm-mode context with one body owned by `ENTITY` and no collider exports. */
function makeWorld(): PluginContext {
  const bridge = partialBridge({});
  const cfg = normalizePhysics3DConfig({});
  const ctx = createPluginContext(cfg, buildLayerRegistry(cfg.layers));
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

const BOX = { type: "box", halfX: 1, halfY: 1, halfZ: 1 } as const;

type Row = {
  label: string;
  exportName: string;
  run: (ctx: PluginContext) => unknown;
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
];

describe("a bridge that lacks a collider export", () => {
  it.each(rows)(
    "$label throws a TypeError that names the export, never answers false or falls back",
    ({ exportName, run }) => {
      const ctx = makeWorld();

      const thrown = thrownBy(() => run(ctx));

      expect(thrown).toBeInstanceOf(TypeError);
      expect(thrown).toHaveProperty("message", expect.stringContaining(exportName));
      expect(registered(ctx)).toBe(0);
    },
  );
});
