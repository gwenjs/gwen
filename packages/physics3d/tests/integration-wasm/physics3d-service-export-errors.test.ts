/**
 * A physics3d command that Rust rejects keeps its `PHYSICS3D:` code and names the export. The
 * registry owns the body and Rust no longer holds it: a desync that the registry checks cannot see.
 * Every case runs on the real `gwen-core` WASM.
 */
import { describe, expect, it } from "vitest";

import { GwenWasmError, unpackEntityId } from "#gwen/core";
import type { EntityId } from "#gwen/core";
import type { WasmEnginePhysics3D } from "../../src/plugin/bridge";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { BodyKind } from "../../src/types/bodies";
import type { Physics3DAPI } from "../../src/types/api";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";

interface Row {
  readonly name: string;
  readonly kind: BodyKind;
  readonly exportName: string;
  readonly call: (physics: Physics3DAPI, id: EntityId) => unknown;
}

const ROWS: readonly Row[] = [
  {
    name: "getBodyKind",
    kind: "dynamic",
    exportName: "physics3d_get_body_kind",
    call: (p, id) => p.getBodyKind(id),
  },
  {
    name: "setBodyKind",
    kind: "dynamic",
    exportName: "physics3d_set_body_kind",
    call: (p, id) => p.setBodyKind(id, "kinematic"),
  },
  {
    name: "applyImpulse",
    kind: "dynamic",
    exportName: "physics3d_apply_impulse",
    call: (p, id) => p.applyImpulse(id, { x: 1 }),
  },
  {
    name: "applyAngularImpulse",
    kind: "dynamic",
    exportName: "physics3d_apply_angular_impulse",
    call: (p, id) => p.applyAngularImpulse(id, { x: 1 }),
  },
  {
    name: "setLinearVelocity",
    kind: "dynamic",
    exportName: "physics3d_set_linear_velocity",
    call: (p, id) => p.setLinearVelocity(id, { x: 1, y: 1, z: 1 }),
  },
  {
    name: "setLinearVelocity with a partial vector",
    kind: "dynamic",
    exportName: "physics3d_set_linear_velocity",
    call: (p, id) => p.setLinearVelocity(id, { x: 1 }),
  },
  {
    name: "setAngularVelocity",
    kind: "dynamic",
    exportName: "physics3d_set_angular_velocity",
    call: (p, id) => p.setAngularVelocity(id, { x: 1, y: 1, z: 1 }),
  },
  {
    name: "setAngularVelocity with a partial vector",
    kind: "dynamic",
    exportName: "physics3d_set_angular_velocity",
    call: (p, id) => p.setAngularVelocity(id, { x: 1 }),
  },
  {
    name: "setKinematicPosition",
    kind: "kinematic",
    exportName: "physics3d_set_kinematic_position",
    call: (p, id) => p.setKinematicPosition(id, { x: 1, y: 1, z: 1 }),
  },
  {
    name: "addForce",
    kind: "dynamic",
    exportName: "physics3d_add_force",
    call: (p, id) => p.addForce(id, { x: 1 }),
  },
  {
    name: "addTorque",
    kind: "dynamic",
    exportName: "physics3d_add_torque",
    call: (p, id) => p.addTorque(id, { x: 1 }),
  },
  {
    name: "addForceAtPoint",
    kind: "dynamic",
    exportName: "physics3d_add_force_at_point",
    call: (p, id) => p.addForceAtPoint(id, { x: 1 }, { x: 0 }),
  },
  {
    name: "setGravityScale",
    kind: "dynamic",
    exportName: "physics3d_set_gravity_scale",
    call: (p, id) => p.setGravityScale(id, 2),
  },
  {
    name: "getGravityScale",
    kind: "dynamic",
    exportName: "physics3d_get_gravity_scale",
    call: (p, id) => p.getGravityScale(id),
  },
  {
    name: "lockTranslations",
    kind: "dynamic",
    exportName: "physics3d_lock_translations",
    call: (p, id) => p.lockTranslations(id, true, true, true),
  },
  {
    name: "lockRotations",
    kind: "dynamic",
    exportName: "physics3d_lock_rotations",
    call: (p, id) => p.lockRotations(id, true, true, true),
  },
  {
    name: "setBodySleeping",
    kind: "dynamic",
    exportName: "physics3d_set_body_sleeping",
    call: (p, id) => p.setBodySleeping(id, true),
  },
  {
    name: "isBodySleeping",
    kind: "dynamic",
    exportName: "physics3d_is_body_sleeping",
    call: (p, id) => p.isBodySleeping(id),
  },
  {
    name: "getSensorState",
    kind: "dynamic",
    exportName: "physics3d_get_sensor_state",
    call: (p, id) => p.getSensorState(id, 1),
  },
  {
    name: "updateSensorState",
    kind: "dynamic",
    exportName: "physics3d_update_sensor_state",
    call: (p, id) => p.updateSensorState(id, 1, true, 1),
  },
];

function isPhysics3D(engine: object): engine is WasmEnginePhysics3D {
  return "physics3d_add_body" in engine;
}

function rawPhysics(handle: RealEngineHandle): WasmEnginePhysics3D {
  const bridge = handle.bridge.engine();
  if (!isPhysics3D(bridge)) throw new Error("expected the physics3d bridge");
  return bridge;
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

describe("physics3d service commands that Rust rejects (real wasm)", () => {
  it.each(ROWS)(
    "$name throws PHYSICS3D:BODY_NOT_FOUND naming $exportName",
    async ({ kind, exportName, call }) => {
      const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
      try {
        await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: -10, z: 0 } }));
        const physics = handle.engine.inject("physics3d");
        const id = handle.engine.createEntity();
        physics.createBody(id, { kind });
        // Rust loses the body while the plugin registry still owns it.
        expect(rawPhysics(handle).physics3d_remove_body(unpackEntityId(id).index)).toBe(true);

        const err = caught(() => call(physics, id));

        expect(err).toBeInstanceOf(GwenWasmError);
        if (!(err instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
        expect(err.code).toBe("PHYSICS3D:BODY_NOT_FOUND");
        expect(err.exportName).toBe(exportName);
      } finally {
        await handle.dispose();
      }
    },
  );
});
