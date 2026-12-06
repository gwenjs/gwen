/**
 * A physics3d service kept after `engine.stop()` answers as it did before the call path changed:
 * the registry is empty, a read answers its empty value, and the two calls that need the live
 * WASM world throw their typed error. Every case runs on the real `gwen-core` WASM.
 */
import { describe, expect, it } from "vitest";

import { GwenError } from "@gwenjs/schema";
import { createRealEngine } from "./harness.js";
import "../../../physics3d/src/augment";
import { Physics3DPlugin } from "../../../physics3d/src/plugin/index";
import type { Physics3DAPI } from "../../../physics3d/src/types";

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

function codeOf(err: unknown): string | undefined {
  return err instanceof GwenError ? err.code : undefined;
}

describe("physics3d service kept after engine.stop() (real wasm)", () => {
  it("answers every call as before: empty reads, typed errors for the two WASM calls", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 64,
      physicsHz: 60,
    });
    try {
      await handle.engine.use(Physics3DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0, z: 0 } }));
      const physics: Physics3DAPI = handle.engine.inject("physics3d");
      const id = handle.engine.createEntity();
      physics.createBody(id, { kind: "dynamic", initialPosition: { x: 1, y: 2, z: 3 } });
      expect(physics.hasBody(id)).toBe(true);
      expect(physics.getBodyCount()).toBe(1);

      await handle.dispose();

      expect(physics.hasBody(id)).toBe(false);
      expect(physics.getBodyCount()).toBe(0);
      expect(physics.isReady()).toBe(false);
      expect(physics.getBodyKind(id)).toBeUndefined();
      expect(physics.getLinearVelocity(id)).toBeUndefined();
      expect(physics.applyImpulse(id, { x: 1 })).toBe(false);
      expect(physics.setLinearVelocity(id, { x: 1, y: 1, z: 1 })).toBe(false);
      expect(physics.addForce(id, { x: 1 })).toBeUndefined();
      expect(
        physics.addCompoundCollider(id, {
          shapes: [{ type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 }],
        }),
      ).toBeNull();
      expect(codeOf(caught(() => physics.step(1 / 60)))).toBe("PHYSICS3D:NOT_INITIALIZED");
      expect(
        codeOf(
          caught(() =>
            physics.bulkStepKinematics(
              new Uint32Array([0]),
              new Float32Array([1]),
              new Float32Array([0]),
              new Float32Array([0]),
              1 / 60,
            ),
          ),
        ),
      ).toBe("CORE:ENGINE_DISPOSED");
    } finally {
      await handle.dispose();
    }
  });
});
