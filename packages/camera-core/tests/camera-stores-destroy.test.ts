// packages/camera-core/tests/camera-stores-destroy.test.ts
/**
 * @file `entity:destroy` empties the camera side stores of the engine that destroyed the entity,
 * whoever destroyed it, and only of that engine.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenEngine } from "#gwen/core";
import { defineActor, useActor } from "#gwen/actor";
import type { EntityId } from "@gwenjs/schema";
import { getCameraStores } from "../src/camera-stores.js";
import { setCameraPath } from "../src/engine-verbs.js";
import { XRCameraPrefab } from "../src/xr-camera-prefab.js";
import { useXRCamera } from "../src/use-xr-camera.js";
import { addCamera, closeEngines, makeEngine } from "./helpers/camera-harness.js";

afterEach(closeEngines);

const XRActor = defineActor(XRCameraPrefab, () => useXRCamera({ viewport: "main" }));

/** A camera with a bound viewport and a path that does not finish. */
function addPathCamera(engine: GwenEngine): EntityId {
  const id = addCamera(engine, { path: true });
  setCameraPath(engine, id, {
    waypoints: [{ position: { x: 5, y: 5, z: 0 }, duration: 1000 }],
    opts: {},
    elapsed: 0,
  });
  return id;
}

/** An XR camera whose views were set through its handle: its `matrices` entry exists. */
async function addXRCamera(engine: GwenEngine): Promise<EntityId> {
  await engine.use(XRActor._plugin);
  const actor = engine.run(() => useActor(XRActor));
  const id = actor.spawn();
  actor
    .get()
    ?._setViews([
      { eye: "none", viewMatrix: new Float32Array(16), projectionMatrix: new Float32Array(16) },
    ]);
  expect(getCameraStores(engine).matrices.has(id)).toBe(true);
  return id;
}

describe("camera stores on entity:destroy", () => {
  it("20 scene entries destroyed by destroyEntity leave one entry per store", async () => {
    const engine = await makeEngine();
    const survivor = addPathCamera(engine);
    const stores = getCameraStores(engine);

    const entries: EntityId[] = [];
    for (let entry = 0; entry < 20; entry += 1) entries.push(addPathCamera(engine));
    const xr = await addXRCamera(engine);
    expect(stores.viewports.size).toBe(22);
    expect(stores.paths.size).toBe(21);

    for (const id of entries) engine.destroyEntity(id);
    engine.destroyEntity(xr);

    expect(stores.matrices.size).toBe(0);
    expect([...stores.viewports.keys()]).toEqual([survivor]);
    expect([...stores.paths.keys()]).toEqual([survivor]);
  });

  it("destroying a camera in engine A empties its stores and leaves engine B unchanged", async () => {
    const engineA = await makeEngine();
    const engineB = await makeEngine();
    const idA = addPathCamera(engineA);
    const idB = addPathCamera(engineB);
    const xrA = await addXRCamera(engineA);
    const xrB = await addXRCamera(engineB);
    expect(idA).toBe(idB);
    expect(xrA).toBe(xrB);

    const storesA = getCameraStores(engineA);
    const storesB = getCameraStores(engineB);
    const before = {
      viewports: new Map(storesB.viewports),
      paths: new Map(storesB.paths),
      matrices: new Map(storesB.matrices),
    };

    engineA.destroyEntity(idA);
    engineA.destroyEntity(xrA);

    expect(storesA.viewports.size).toBe(0);
    expect(storesA.paths.size).toBe(0);
    expect(storesA.matrices.size).toBe(0);
    expect(storesB.viewports).toEqual(before.viewports);
    expect(storesB.paths).toEqual(before.paths);
    expect(storesB.matrices).toEqual(before.matrices);
    expect(storesB.viewports.size).toBe(2);
  });
});
