/**
 * A physics3d bridge that lacks a body, force or character controller export throws a
 * `TypeError` that names the export. The plugin never skips the call, leaves a body unlocked,
 * drops a force, or hands back an inert character controller. No real build lacks one of these
 * exports (the golden lists all of them), so each row hands the plugin sub-modules a
 * `partialBridge` fake that lists the exports the path needs and not the one under test. The
 * present side stays covered by `wasm-backend.test.ts` (Group A and Group D, RFC-09),
 * `gaps.test.ts` (character controller) and `wasm-errors.test.ts`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createEntityId } from "@gwenjs/core";
import type { EntityId } from "@gwenjs/core";
import { engineContext } from "@gwenjs/core/internal";

import { buildLayerRegistry, normalizePhysics3DConfig } from "../src/config";
import type { Physics3DBridgeRuntime, Physics3DWasmBridge } from "../src/plugin/bridge";
import { createBody, removeBody } from "../src/plugin/body-management";
import { createCharacterControllerMethods } from "../src/plugin/character-controller";
import { createForcesAndConstraints } from "../src/plugin/forces-and-constraints";
import { createPluginContext, type PluginContext } from "../src/plugin/plugin-context";
import type { Physics3DBodyHandle } from "../src/types";
import { fakeEngine } from "./support/fake-engine";
import { partialBridge } from "./support/partial-bridge";

const SLOT = 5;
const ENTITY: EntityId = createEntityId(SLOT, 0);

afterEach(() => {
  engineContext.unset();
});

/** A wasm-mode context whose bridge lists only `exports`, with one body owned by `ENTITY`. */
function makeContext(exports: Partial<Physics3DWasmBridge>): PluginContext {
  const bridge = partialBridge(exports);
  const cfg = normalizePhysics3DConfig({});
  const ctx = createPluginContext(cfg, buildLayerRegistry(cfg.layers), fakeEngine({}));
  const memory = new WebAssembly.Memory({ initial: 1 });
  const runtime: Physics3DBridgeRuntime = {
    variant: "physics3d",
    getPhysicsBridge: () => bridge,
    getLinearMemory: () => memory,
    allocSharedBuffer: () => 0,
    freeSharedBuffer: () => {},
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

/** Make the engine context that `addCharacterController` reads (`useEngine`). */
function openEngineContext(): void {
  engineContext.set(fakeEngine({}), true);
}

type Row = {
  label: string;
  exportName: string;
  exports: Partial<Physics3DWasmBridge>;
  run: (ctx: PluginContext) => unknown;
};

const rows: Row[] = [
  {
    label: "addForce",
    exportName: "physics3d_add_force",
    exports: {},
    run: (ctx) => createForcesAndConstraints(ctx).addForce(ENTITY, { x: 1 }),
  },
  {
    label: "addTorque",
    exportName: "physics3d_add_torque",
    exports: {},
    run: (ctx) => createForcesAndConstraints(ctx).addTorque(ENTITY, { y: 1 }),
  },
  {
    label: "addForceAtPoint",
    exportName: "physics3d_add_force_at_point",
    exports: {},
    run: (ctx) => createForcesAndConstraints(ctx).addForceAtPoint(ENTITY, { x: 1 }, { y: 1 }),
  },
  {
    label: "setGravityScale",
    exportName: "physics3d_set_gravity_scale",
    exports: {},
    run: (ctx) => createForcesAndConstraints(ctx).setGravityScale(ENTITY, 0.5),
  },
  {
    label: "lockTranslations",
    exportName: "physics3d_lock_translations",
    exports: {},
    run: (ctx) => createForcesAndConstraints(ctx).lockTranslations(ENTITY, true, false, true),
  },
  {
    label: "lockRotations",
    exportName: "physics3d_lock_rotations",
    exports: {},
    run: (ctx) => createForcesAndConstraints(ctx).lockRotations(ENTITY, true, true, false),
  },
  {
    label: "setBodySleeping",
    exportName: "physics3d_set_body_sleeping",
    exports: {},
    run: (ctx) => createForcesAndConstraints(ctx).setBodySleeping(ENTITY, true),
  },
  {
    label: "wakeAll",
    exportName: "physics3d_wake_all",
    exports: {},
    run: (ctx) => createForcesAndConstraints(ctx).wakeAll(),
  },
  {
    label: "createBody with fixedRotation",
    exportName: "physics3d_lock_rotations",
    exports: { physics3d_add_body: () => true, physics3d_remove_body: () => true },
    run: (ctx) => createBody(ctx, ENTITY, { fixedRotation: true }, () => true),
  },
  {
    label: "createBody with quality high",
    exportName: "physics3d_set_body_solver_iterations",
    exports: { physics3d_add_body: () => true, physics3d_remove_body: () => true },
    run: (ctx) => createBody(ctx, ENTITY, { quality: "high" }, () => true),
  },
  {
    label: "removeBody of a body that owns a character controller",
    exportName: "physics3d_remove_character_controller",
    exports: {
      physics3d_remove_body: () => true,
      physics3d_add_character_controller: () => 0,
    },
    run: (ctx) => {
      openEngineContext();
      createCharacterControllerMethods(ctx).addCharacterController(ENTITY);
      return removeBody(ctx, ENTITY);
    },
  },
  {
    label: "addCharacterController",
    exportName: "physics3d_add_character_controller",
    exports: {},
    run: (ctx) => {
      openEngineContext();
      return createCharacterControllerMethods(ctx).addCharacterController(ENTITY);
    },
  },
  {
    label: "the character controller handle move",
    exportName: "physics3d_character_controller_move",
    exports: { physics3d_add_character_controller: () => 0 },
    run: (ctx) => {
      openEngineContext();
      // A set-up plugin holds its engine; a torn-down one refuses `move()` before the bridge.
      ctx._engine = fakeEngine({});
      const handle = createCharacterControllerMethods(ctx).addCharacterController(ENTITY);
      return handle.move({ x: 1, y: 0, z: 0 }, 1 / 60);
    },
  },
  {
    label: "removeCharacterController",
    exportName: "physics3d_remove_character_controller",
    exports: { physics3d_add_character_controller: () => 0 },
    run: (ctx) => {
      openEngineContext();
      createCharacterControllerMethods(ctx).addCharacterController(ENTITY);
      return createCharacterControllerMethods(ctx).removeCharacterController(ENTITY);
    },
  },
];

describe("a bridge that lacks a body, force or character controller export", () => {
  it.each(rows)(
    "$label throws a TypeError that names the export, never skips the call",
    ({ exportName, exports, run: call }) => {
      const run = () => call(makeContext(exports));
      expect(run).toThrow(TypeError);
      expect(run).toThrow(new RegExp(exportName));
    },
  );
});
