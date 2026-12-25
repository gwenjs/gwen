/**
 * A mesh load belongs to one body, and the actor record takes a mesh and tells the adder: real
 * WASM and real BVH build, dev and production. Only the network and the worker thread are gated.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { entityIndex, type EntityId } from "@gwenjs/schema";
import type { Collider3D } from "../../src/plugin/actor-body";
import { _bvhWorkerCallbacks } from "../../src/plugin/bvh";
import { build_bvh_buffer, initSync } from "../../wasm/bvh/gwen_core.js";
import {
  box,
  codeOf,
  disposeActorWorlds,
  openActorWorld,
  thrown,
  useRecord,
  useShape,
} from "../support/actor-world";

type World = Awaited<ReturnType<typeof openActorWorld>>;
type Source = Parameters<typeof import("../../src/plugin/actor-mesh").meshHook>[0];
type Load = Parameters<Source["added"]>[0];

const HOOK = new URL("../../src/plugin/actor-mesh.ts", import.meta.url);
let meshHook: typeof import("../../src/plugin/actor-mesh").meshHook | undefined;

beforeAll(async () => {
  const wasm = new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(fileURLToPath(wasm)) });
  if (existsSync(HOOK)) meshHook = (await import("../../src/plugin/actor-mesh")).meshHook;
});

afterEach(async () => {
  await disposeActorWorlds();
  vi.unstubAllGlobals();
  for (const job of _bvhWorkerCallbacks.values()) clearTimeout(job.timeoutId);
  _bvhWorkerCallbacks.clear();
  waiting.length = 0;
});

/** The loads that answer only when the test says so, in the order they started. */
const waiting: (() => void)[] = [];
let brokenWorker = false;

type Job = { id: number; vertices: Float32Array; indices: Uint32Array };

/** A url with "missing" is a 404. Every other url is the baked square at the origin. */
function gateLoads(): void {
  brokenWorker = false;
  vi.stubGlobal("fetch", (url: string) => {
    return new Promise<Response>((resolve) => {
      waiting.push(() => {
        const { vertices, indices } = ground();
        resolve(
          url.includes("missing")
            ? new Response(null, { status: 404 })
            : new Response(new Uint8Array(build_bvh_buffer(vertices, indices))),
        );
      });
    });
  });
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      postMessage({ id, vertices, indices }: Job): void {
        waiting.push(() => {
          const data = brokenWorker
            ? { id, bvhBytes: null, error: "broken worker" }
            : { id, bvhBytes: build_bvh_buffer(vertices, indices), error: null };
          this.onmessage?.({ data });
        });
      }
    },
  );
}

/** Ends every load in flight and runs what waits for them. */
async function answer(): Promise<void> {
  for (const end of waiting.splice(0)) end();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** A square 1 m wide with its top at 0.5, centred on `x`, cut in `cells` x `cells`. */
function ground(x = 0, cells = 1) {
  const side = cells + 1;
  const vertices = new Float32Array(side * side * 3);
  for (let row = 0; row < side; row += 1) {
    for (let col = 0; col < side; col += 1) {
      vertices.set([x - 0.5 + col / cells, 0.5, -0.5 + row / cells], (row * side + col) * 3);
    }
  }
  const indices = new Uint32Array(cells * cells * 6);
  for (let row = 0; row < cells; row += 1) {
    for (let col = 0; col < cells; col += 1) {
      const a = row * side + col;
      indices.set([a, a + side, a + 1, a + 1, a + side, a + side + 1], (row * cells + col) * 6);
    }
  }
  return { vertices, indices };
}
/** 512 triangles: built in the worker. */
const BIG = 16;
const URL_OF_SQUARE = "/bvh/flat.bin";
const NO_ARRAYS = { vertices: new Float32Array(0), indices: new Uint32Array(0) };

type Form = "small" | "big" | "url";
const SLOW = ["url", "big"] as const;

/** A source that keeps what it is told, and what the `ready` of each load has done since. */
function listen(url?: string) {
  const loads: Load[] = [];
  const seen: ReturnType<typeof watch>[] = [];
  const refusals: unknown[] = [];
  const source: Source = {
    ...(url === undefined ? {} : { url }),
    added: (load) => {
      loads.push(load);
      seen.push(watch(load));
    },
    refused: (error) => void refusals.push(error),
  };
  const ready = (i: number) => seen[i]?.is ?? "no load";
  return { loads, refusals, source, ready };
}
type Told = ReturnType<typeof listen>;

/** The mesh of a record, with the hook once the sources have one. */
function hooked(points: ReturnType<typeof ground>, told: Told, offsetX = 0): Collider3D {
  return {
    shape: { type: "mesh", ...points },
    offsetX,
    ...(meshHook && { mesh: meshHook(told.source) }),
  };
}

function meshAt(form: Form, x = 0, told = listen(form === "url" ? URL_OF_SQUARE : undefined)) {
  const points = form === "url" ? NO_ARRAYS : ground(0, form === "big" ? BIG : 1);
  return { told, collider: hooked(points, told, x) };
}

/** What `ready` has done so far: `"pending"`, `"resolved"` or the code of the rejection. */
function watch(load: { readonly ready: Promise<void> } | null | undefined) {
  const seen = { is: load ? "pending" : "no load" };
  load?.ready.then(
    () => (seen.is = "resolved"),
    (error: unknown) => (seen.is = codeOf(error)),
  );
  return seen;
}

/** Which of fresh balls at `places` rest on a top 0.5 high. They are removed after. */
async function holds(world: World, ...places: number[]) {
  const balls = places.map((x) => world.ball(x));
  await world.advance(90);
  const held = world.rests(balls);
  for (const ball of balls) world.physics.removeBody(ball);
  return held;
}

/** A static body of the service. */
function fixed(world: World): EntityId {
  const id = world.engine.createEntity();
  world.physics.createBody(id, { kind: "fixed" });
  return id;
}

/** Adds the mesh `colliderId` 7 of the service on the body of `id`, and watches its load. */
function serviceMesh(world: World, id: EntityId, form: "url" | "big", x = 0) {
  world.physics.addCollider(id, {
    colliderId: 7,
    ...(form === "url"
      ? { shape: { type: "mesh", ...NO_ARRAYS }, __bvhUrl: URL_OF_SQUARE, offsetX: x }
      : { shape: { type: "mesh", ...ground(x, BIG) } }),
  });
  return watch(world.physics._getBvhLoadState(7));
}

/** Spawns an actor with `colliders` on its record. */
async function spawnWith(world: World, ...colliders: Collider3D[]) {
  let record: ReturnType<typeof useRecord> | undefined;
  let handles: ReturnType<typeof useShape>[] = [];
  let id: EntityId | undefined;
  const outcome = await world
    .spawn(() => {
      record = useRecord();
      handles = colliders.map(useShape);
    })
    .then(
      (spawned) => {
        id = spawned;
        return "spawned";
      },
      (error: unknown) => codeOf(error),
    );
  return { outcome, id, record, handles };
}

describe("mesh loads of the actor body", () => {
  it("a removed body's load adds nothing", async () => {
    gateLoads();
    for (const form of SLOW) {
      for (const sameId of [false, true]) {
        const world = await openActorWorld();
        const first = fixed(world);
        const ready = serviceMesh(world, first, form);
        world.engine.destroyEntity(first);
        const next = fixed(world);
        expect(entityIndex(next)).toBe(entityIndex(first));
        if (sameId) {
          world.physics.addCollider(next, { ...box(8), colliderId: 7 });
          world.physics.removeCollider(next, 7);
        }
        await answer();
        const label = `${form} sameId=${sameId}`;
        expect([label, ready.is, await holds(world, 0)]).toEqual([
          label,
          "PHYSICS3D:BODY_NOT_FOUND",
          [false],
        ]);
        await world.close();
      }
    }
  });

  it("one id on two bodies, two loads", async () => {
    gateLoads();
    for (const form of SLOW) {
      const world = await openActorWorld();
      const [a, b] = [fixed(world), fixed(world)];
      serviceMesh(world, a, form, 0);
      serviceMesh(world, b, form, 4);
      world.physics.removeCollider(a, 7);
      await answer();
      expect([form, await holds(world, 0, 4)]).toEqual([form, [false, true]]);
      await world.close();

      // Both land: removing either one leaves the other.
      for (const gone of [0, 1]) {
        const both = await openActorWorld();
        const ids = [fixed(both), fixed(both)];
        ids.forEach((id, i) => serviceMesh(both, id, form, i * 4));
        await answer();
        expect([form, await holds(both, 0, 4)]).toEqual([form, [true, true]]);
        both.physics.removeCollider(ids[gone] ?? a, 7);
        expect([form, await holds(both, 0, 4)]).toEqual([form, [gone !== 0, gone !== 1]]);
        await both.close();
      }

      // The load started last answers, on a body remade too.
      const last = await openActorWorld();
      const [c, d] = [fixed(last), fixed(last)];
      serviceMesh(last, c, form, 0);
      serviceMesh(last, d, form, 4);
      last.physics.removeBody(c);
      last.physics.createBody(c, { kind: "fixed" });
      serviceMesh(last, c, form, 0);
      last.physics._getBvhLoadState(7)?.abort();
      await answer();
      expect([form, await holds(last, 0, 4)]).toEqual([form, [false, true]]);
      await last.close();
    }
  });

  it("two actors keep their loads", async () => {
    gateLoads();
    for (const removeFirst of [false, true]) {
      const world = await openActorWorld();
      const first = await spawnWith(world, meshAt("big", 0).collider);
      await spawnWith(world, meshAt("big", 4).collider);
      if (removeFirst) first.handles[0]?.remove();
      await answer();
      expect([removeFirst, await holds(world, 0, 4)]).toEqual([removeFirst, [!removeFirst, true]]);
      await world.close();
    }
  });

  it("the record loads a baked url", async () => {
    gateLoads();
    const world = await openActorWorld();
    const { outcome } = await spawnWith(world, meshAt("url").collider);
    await answer();
    expect([outcome, await holds(world, 0)]).toEqual(["spawned", [true]]);
  });

  it("each add is told", async () => {
    gateLoads();
    for (const late of [false, true]) {
      for (const form of ["small", "url", "big"] as const) {
        const world = await openActorWorld();
        const { told, collider } = meshAt(form);
        if (late) (await spawnWith(world)).record?.add(collider);
        else await spawnWith(world, collider);
        const label = `${form} late=${late}`;
        const first = form === "small" ? "no load" : "pending";
        expect([label, told.loads.length, told.ready(0)]).toEqual([label, 1, first]);
        await answer();
        const last = form === "small" ? "no load" : "resolved";
        expect([label, told.ready(0), await holds(world, 0)]).toEqual([label, last, [true]]);
        await world.close();
      }
      for (const form of SLOW) {
        const world = await openActorWorld();
        const { told, collider } = meshAt(form);
        if (late) (await spawnWith(world)).record?.add(collider);
        else await spawnWith(world, collider);
        told.loads[0]?.abort();
        await answer();
        expect([form, late, await holds(world, 0)]).toEqual([form, late, [false]]);
        await world.close();
      }
      for (const form of SLOW) {
        const world = await openActorWorld();
        const told = listen(form === "url" ? "/bvh/missing.bin" : undefined);
        const { collider } = meshAt(form, 0, told);
        brokenWorker = true;
        let id: EntityId | undefined;
        if (late) {
          const spawned = await spawnWith(world);
          spawned.record?.add(collider);
          id = spawned.id;
        } else id = (await spawnWith(world, collider)).id;
        await answer();
        const held = id === undefined ? undefined : world.physics.hasBody(id);
        expect([form, late, told.ready(0), told.refusals, held]).toEqual([
          form,
          late,
          "PHYSICS3D:BVH_LOAD_FAILED",
          [],
          true,
        ]);
        await world.close();
        brokenWorker = false;
      }
    }
  });

  it("a refused mesh is told", async () => {
    const { vertices, indices } = ground();
    const bad = [
      [NO_ARRAYS, "PHYSICS3D:INVALID_SHAPE"],
      [{ vertices, indices: new Uint32Array([0, 1, 9]) }, "PHYSICS3D:INVALID_SHAPE"],
      [{ vertices, indices: indices.slice(0, 2) }, "PHYSICS3D:INVALID_MESH_BUFFER"],
    ] as const;
    for (const [points, code] of bad) {
      const world = await openActorWorld();
      const atBuild = listen();
      const spawned = await spawnWith(world, hooked(points, atBuild));
      expect([spawned.outcome, atBuild.refusals.map(codeOf)]).toEqual([code, [code]]);
      expect(world.physics.getBodyCount()).toBe(0);

      const late = await spawnWith(world, box(8));
      const atAdd = listen();
      const error = thrown(() => void late.record?.add(hooked(points, atAdd)));
      expect([codeOf(error), atAdd.refusals, atAdd.loads]).toEqual([code, [error], []]);
      expect([world.physics.getBodyCount(), await holds(world, 8)]).toEqual([1, [true]]);
      await world.close();
    }
  });

  it("disable then enable in a load", async () => {
    gateLoads();
    for (const form of SLOW) {
      const world = await openActorWorld();
      const { told, collider } = meshAt(form);
      const { record, handles } = await spawnWith(world, collider);
      record?.disable();
      record?.enable();
      await answer();
      const ended = [form, told.ready(0), told.ready(1)];
      expect(ended).toEqual([form, "PHYSICS3D:BODY_NOT_FOUND", "resolved"]);
      expect([form, await holds(world, 0)]).toEqual([form, [true]]);
      // One mesh only: none is left.
      handles[0]?.remove();
      expect([form, await holds(world, 0)]).toEqual([form, [false]]);
      await world.close();
    }
  });

  it("a loading mesh takes changes", async () => {
    gateLoads();
    for (const state of ["loading", "failed", "aborted"] as const) {
      for (const form of SLOW) {
        const world = await openActorWorld();
        const missing = state === "failed" && form === "url";
        const told = listen(
          form === "url" ? (missing ? "/bvh/missing.bin" : URL_OF_SQUARE) : undefined,
        );
        const { collider } = meshAt(form, 0, told);
        brokenWorker = state === "failed";
        const second = meshAt(form, 4, told).collider;
        const { record, handles } = await spawnWith(world, collider, second);
        const [mesh, removed] = handles;
        if (state === "failed") await answer();
        if (state === "aborted") for (const load of told.loads) load?.abort();
        const ended = state === "failed" ? "PHYSICS3D:BVH_LOAD_FAILED" : "pending";
        expect([state, form, told.ready(1)]).toEqual([state, form, ended]);
        const error = thrown(() => {
          // Before any rebuild: it meets the mesh in the state under test.
          removed?.remove();
          if (mesh) mesh.enabled = false;
          mesh?.setMaterial({ restitution: 1 });
          record?.disable();
          record?.enable();
          if (mesh) mesh.enabled = true;
          if (mesh) mesh.enabled = false;
          mesh?.remove();
        });
        expect([state, form, error]).toEqual([state, form, undefined]);
        await answer();
        await world.close();
        brokenWorker = false;
      }
    }

    // A rebuild in a load puts the mesh in the world: it takes changes from then.
    const rebuilt = await openActorWorld();
    const { handles, id } = await spawnWith(rebuilt, meshAt("url").collider);
    const next = ground(4);
    if (id !== undefined) rebuilt.physics.rebuildMeshCollider(id, 0, next.vertices, next.indices);
    expect(await holds(rebuilt, 4)).toEqual([true]);
    if (handles[0]) handles[0].enabled = false;
    expect(await holds(rebuilt, 4)).toEqual([false]);
    await answer();
    await rebuilt.close();

    // Written again once the mesh is there, the values hold.
    for (const form of SLOW) {
      const world = await openActorWorld();
      const off = meshAt(form, 0);
      const bouncy = meshAt(form, 4);
      const { handles } = await spawnWith(world, off.collider, bouncy.collider);
      const early = thrown(() => {
        if (handles[0]) handles[0].enabled = false;
        handles[1]?.setMaterial({ restitution: 1 });
      });
      expect([form, early]).toEqual([form, undefined]);
      await answer();
      if (handles[0]) handles[0].enabled = false;
      handles[1]?.setMaterial({ restitution: 1 });
      const balls = [world.ball(0, 3), world.ball(4, 3)];
      const up = await world.rebounds(balls, 90);
      expect([form, world.rests(balls)[0], (up[1] ?? 0) > 2]).toEqual([form, false, true]);
      await world.close();
    }
  });
});
