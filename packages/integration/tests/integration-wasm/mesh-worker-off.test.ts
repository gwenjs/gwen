/**
 * `__GWEN_PHYSICS3D_MESH_WORKER__` false, on the real `gwen-core` WASM: a big mesh is built at once
 * with no worker, and a baked mesh still loads.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p3 from "@gwenjs/physics3d";

/** The BVH baker is a wasm artifact of `@gwenjs/physics3d` that no export names. */
async function bake(vertices: Float32Array, indices: Uint32Array): Promise<Uint8Array> {
  const manifest = createRequire(import.meta.url).resolve("@gwenjs/physics3d/package.json");
  const wasm = join(dirname(manifest), "wasm", "bvh");
  const glue: unknown = await import(pathToFileURL(join(wasm, "gwen_core.js")).href);
  if (typeof glue !== "object" || glue === null) throw new Error("no BVH glue");
  if (!("initSync" in glue) || typeof glue.initSync !== "function") throw new Error("no initSync");
  if (!("build_bvh_buffer" in glue) || typeof glue.build_bvh_buffer !== "function") {
    throw new Error("no build_bvh_buffer");
  }
  glue.initSync({ module: readFileSync(join(wasm, "gwen_core_bg.wasm")) });
  const bytes: unknown = glue.build_bvh_buffer(vertices, indices);
  if (!(bytes instanceof Uint8Array)) throw new Error("build_bvh_buffer gave no bytes");
  return bytes;
}

/** A flat floor at y = 0 of 25 x 10 cells of 1 m, two triangles each: 500 triangles. */
function floor(): { vertices: Float32Array; indices: Uint32Array } {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let z = 0; z <= 10; z += 1) {
    for (let x = 0; x <= 25; x += 1) vertices.push(x - 12.5, 0, z - 5);
  }
  for (let z = 0; z < 10; z += 1) {
    for (let x = 0; x < 25; x += 1) {
      const a = z * 26 + x;
      indices.push(a, a + 26, a + 1, a + 1, a + 26, a + 27);
    }
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

describe("physics3d with the mesh worker off (real wasm)", () => {
  const opened: RealEngineHandle[] = [];
  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const handle of opened.splice(0)) await handle.dispose();
  });

  it("off builds big and baked meshes", async () => {
    let workers = 0;
    vi.stubGlobal("__GWEN_PHYSICS3D_MESH_WORKER__", false);
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          workers += 1;
        }
        postMessage(): void {}
      },
    );
    const { vertices, indices } = floor();
    expect(indices.length / 3).toBe(500);
    const baked = await bake(vertices, indices);
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(new Uint8Array(baked))));

    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 16 });
    opened.push(handle);
    await handle.engine.use(p3.Physics3DPlugin({ gravity: { x: 0, y: -9.81, z: 0 } }));
    const physics = handle.engine.inject("physics3d");
    const contacts: p3.CollisionContact[] = [];
    handle.engine.hooks.hook("physics:collision", (list) => void contacts.push(...list));

    /** A fixed floor at `x` and a ball 1 m above it. */
    const drop = (x: number, colliderId: number, bvhUrl?: string): [EntityId, EntityId] => {
      const ground = handle.engine.createEntity();
      physics.createBody(ground, { kind: "fixed", initialPosition: { x, y: 0, z: 0 } });
      physics.addCollider(ground, {
        shape: { type: "mesh", vertices, indices },
        colliderId,
        ...(bvhUrl === undefined ? {} : { __bvhUrl: bvhUrl }),
      });
      const ball = handle.engine.createEntity();
      physics.createBody(ball, { kind: "dynamic", initialPosition: { x, y: 1, z: 0 } });
      physics.addCollider(ball, { shape: { type: "sphere", radius: 0.5 }, colliderId: 0 });
      return [ground, ball];
    };
    const big = drop(0, 1);
    const streamed = drop(100, 2, "/bvh/floor.bin");
    expect(workers).toBe(0);
    await physics._getBvhLoadState(2)?.ready;
    await handle.advance(90, 1 / 60);

    for (const [ground, ball] of [big, streamed]) {
      expect(physics.getBodyState(ball)?.position.y).toBeCloseTo(0.5, 1);
      const touched = contacts.some(
        (c) =>
          (c.entityA === ground && c.entityB === ball) ||
          (c.entityA === ball && c.entityB === ground),
      );
      expect(touched).toBe(true);
    }
    expect(workers).toBe(0);
  });
});
