// packages/camera-core/tests/camera-clock-destroy.test.ts
/**
 * @file A destroyed real-clock camera leaves both per-engine sets of its engine and only of that
 * engine: the cameras on real time (`getRealClockCameras`) and the shakes on real time.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import { defineActor, useActor } from "#gwen/actor";
import { OrthographicCameraPrefab } from "../src/camera-prefabs.js";
import { getCameraStores } from "../src/camera-stores.js";
import { addCameraShake } from "../src/engine-verbs.js";
import { useCamera } from "../src/use-camera.js";
import { closeEngines, makeEngine } from "./helpers/camera-harness.js";
import { getRealClockCameras } from "../src/clock.js";

afterEach(closeEngines);

/** The shakes on real time of `engine`, or a note that the store does not hold them yet. */
function realShakes(engine: GwenEngine): EntityId[] | string {
  const stores: { realShakes?: Set<EntityId> } = getCameraStores(engine);
  return stores.realShakes === undefined ? "no set of real shakes" : [...stores.realShakes];
}

/** A camera made with `clock: "real"` whose shake also asks for it. */
async function realCamera(engine: GwenEngine): Promise<EntityId> {
  const Actor = defineActor("DestroyRealCamera", OrthographicCameraPrefab, () =>
    useCamera({ projection: "orthographic", viewport: "main", clock: "real" }),
  );
  await engine.use(Actor._plugin);
  const id = engine.run(() => useActor(Actor)).spawn();
  addCameraShake(engine, id, 1, { clock: "real" });
  return id;
}

describe("real-clock camera cleanup", () => {
  it("destroyed real camera leaves both sets, two engines", async () => {
    const engineA = await makeEngine();
    const engineB = await makeEngine();
    const idA = await realCamera(engineA);
    const idB = await realCamera(engineB);
    expect(idA).toBe(idB);
    expect([...getRealClockCameras(engineA)]).toEqual([idA]);
    expect(realShakes(engineA)).toEqual([idA]);

    engineA.destroyEntity(idA);

    expect([...getRealClockCameras(engineA)]).toEqual([]);
    expect(realShakes(engineA)).toEqual([]);
    expect([...getRealClockCameras(engineB)]).toEqual([idB]);
    expect(realShakes(engineB)).toEqual([idB]);
  });
});
