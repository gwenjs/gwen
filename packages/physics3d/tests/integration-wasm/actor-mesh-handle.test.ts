/**
 * The handle of a mesh on the actor body, `useActorMesh3D`: real WASM and real BVH build, dev and
 * production. Only the network and the worker thread are gated.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { setEntityDormant } from "@gwenjs/core/testing";
import { onDestroy } from "#gwen/actor";
import { entityIndex, type EntityId } from "@gwenjs/schema";
import { usePhysics3D } from "../../src/composables";
import { _bvhWorkerCallbacks } from "../../src/plugin/bvh";
import { build_bvh_buffer, initSync } from "../../wasm/bvh/gwen_core.js";
import {
  box,
  codeOf,
  disposeActorWorlds,
  openActorWorld,
  useBody,
  useRecord,
  useShape,
} from "../support/actor-world";

type World = Awaited<ReturnType<typeof openActorWorld>>;
type Module = typeof import("../../src/plugin/actor-mesh");
type Mesh = ReturnType<Module["useActorMesh3D"]>;
type Options = Parameters<Module["useActorMesh3D"]>[1];
type Body = ReturnType<typeof useRecord>;

/** Partial: a source with no handle yet reads as an assertion, not as a TypeError. */
let sources: Partial<Module> = {};

beforeAll(async () => {
  const wasm = new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(fileURLToPath(wasm)) });
  sources = await import("../../src/plugin/actor-mesh");
});

/** The loads that answer only when the test says so, in the order they started. */
const waiting: (() => void)[] = [];
const missed = new Set<string>();

afterEach(async () => {
  await disposeActorWorlds();
  vi.unstubAllGlobals();
  for (const job of _bvhWorkerCallbacks.values()) clearTimeout(job.timeoutId);
  _bvhWorkerCallbacks.clear();
  waiting.length = 0;
  missed.clear();
});

type Job = { id: number; vertices: Float32Array; indices: Uint32Array };

/** A url with "missing" is a 404 the first time. Every other answer is the square at the origin. */
function gateLoads(): void {
  vi.stubGlobal("fetch", (url: string) => {
    return new Promise<Response>((resolve) => {
      waiting.push(() => {
        const missing = url.includes("missing") && !missed.has(url);
        missed.add(url);
        const { vertices, indices } = ground();
        resolve(
          missing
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
          const bvhBytes = build_bvh_buffer(vertices, indices);
          this.onmessage?.({ data: { id, bvhBytes, error: null } });
        });
      }
    },
  );
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Ends every load in flight and runs what waits for them. */
async function answer(): Promise<void> {
  for (const end of waiting.splice(0)) end();
  await tick();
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

/** Squares around `x` and `x + 8`, drawn the first only. `spoil()` moves it and draws the other. */
function twin(x: number, cells: number) {
  const [first, other] = [ground(x, cells), ground(x + 8, cells)];
  const vertices = new Float32Array([...first.vertices, ...other.vertices]);
  const indices = first.indices.slice();
  const spoil = () => {
    vertices.set(ground(x + 4, cells).vertices);
    indices.set(other.indices.map((index) => index + first.vertices.length / 3));
  };
  return { vertices, indices, spoil };
}

type Form = "small" | "big" | "url";
const FORMS = ["small", "big", "url"] as const;
const SLOW = ["big", "url"] as const;
/** 512 triangles are built in the worker. */
const cellsOf = (form: Form) => (form === "big" ? 16 : 1);
const URL_OF_SQUARE = "/bvh/flat.bin";
const NONE = { vertices: new Float32Array(0), indices: new Uint32Array(0) };

/** A mesh of each form around `x`. */
function optionsOf(form: Form, x = 0): Options {
  return form === "url"
    ? { __bvhUrl: URL_OF_SQUARE, offsetX: x }
    : { ...ground(0, cellsOf(form)), offsetX: x };
}

const useMesh = (options: Options): Mesh | undefined =>
  sources.useActorMesh3D?.(usePhysics3D(), options);

/** What `ready` has done so far: `"pending"`, `"resolved"` or the code of the rejection. */
function watch(mesh: Mesh | undefined) {
  const seen = { is: mesh ? "pending" : "no mesh" };
  mesh?.ready.then(
    () => (seen.is = "resolved"),
    (error: unknown) => (seen.is = codeOf(error)),
  );
  return seen;
}

/** How a `rebuild()` ended. */
const ended = async (run: Promise<void> | undefined) =>
  run === undefined ? "no mesh" : run.then(() => "resolved", codeOf);

const rebuild = (mesh: Mesh | undefined, points: ReturnType<typeof ground>) =>
  ended(mesh?.rebuild(points.vertices, points.indices));

/** Spawns an actor with one mesh on its record, then runs `inFactory` on them. */
async function spawnMesh(
  world: World,
  options: Options,
  inFactory?: (mesh: Mesh | undefined, body: Body) => void,
) {
  let body: Body | undefined;
  let mesh: Mesh | undefined;
  let ready = watch(undefined);
  const id = await world.spawn(() => {
    body = useRecord();
    mesh = useMesh(options);
    ready = watch(mesh);
    inFactory?.(mesh, body);
  });
  return { id, body, mesh, ready };
}

/** How many `engine:stop` listeners the engine holds. It reads them and calls none. */
const stopListeners = (world: World) =>
  world.engine.hooks.callHookWith((listeners) => listeners.length, "engine:stop", []);

/** Which of fresh balls at `places` rest on a top 0.5 high. They are removed after. */
async function holds(world: World, ...places: number[]) {
  const balls = places.map((x) => world.ball(x));
  await world.advance(90);
  const held = world.rests(balls);
  for (const ball of balls) world.physics.removeBody(ball);
  return held;
}

/** Which of fresh balls dropped at `places` bounce up. A ball that falls through does not. */
async function bounces(world: World, ...places: number[]) {
  const balls = places.map((x) => world.ball(x, 3));
  const up = await world.rebounds(balls, 90);
  for (const ball of balls) world.physics.removeBody(ball);
  return up.map((speed) => speed > 2);
}

describe("mesh handle of the actor body", () => {
  it("mesh ready", async () => {
    gateLoads();
    for (const form of FORMS) {
      for (const late of [false, true]) {
        const world = await openActorWorld();
        let body: Body | undefined;
        let mesh: Mesh | undefined;
        let ready = watch(undefined);
        let atFactory: unknown;
        await world.spawn(() => {
          body = late ? useBody("fixed") : useRecord();
          if (late) body.build();
          mesh = useMesh(optionsOf(form));
          ready = watch(mesh);
          atFactory = mesh?.status;
        });
        const label = `${form} late=${late}`;
        const sync = form === "small";
        const first = late && sync ? "active" : "loading";
        expect([label, atFactory, mesh?.status, ready.is]).toEqual([
          label,
          first,
          sync ? "active" : "loading",
          sync ? "resolved" : "pending",
        ]);
        await answer();
        expect([label, mesh?.status, ready.is]).toEqual([label, "active", "resolved"]);
        expect([label, await holds(world, 0)]).toEqual([label, [true]]);
        // A later build of a slow mesh loads again.
        body?.disable();
        body?.enable();
        const again = sync ? "active" : "loading";
        expect([label, mesh?.status, ready.is]).toEqual([label, again, "resolved"]);
        await answer();
        expect([label, mesh?.status, await holds(world, 0)]).toEqual([label, "active", [true]]);
        await world.close();
      }
    }
    const world = await openActorWorld();
    const solid = await spawnMesh(world, optionsOf("small"));
    const sensor = await spawnMesh(world, { ...ground(), offsetX: 4, sensor: true });
    expect([solid.mesh?.isSensor, sensor.mesh?.isSensor]).toEqual([false, true]);
    expect(await holds(world, 0, 4)).toEqual([true, false]);
  });

  it("disabled load", async () => {
    gateLoads();
    for (const form of SLOW) {
      for (const oldAfter of [false, true]) {
        const world = await openActorWorld();
        const { body, mesh, ready } = await spawnMesh(world, optionsOf(form));
        body?.disable();
        if (!oldAfter) await answer();
        const label = `${form} oldAfter=${oldAfter}`;
        expect([label, mesh?.status, ready.is]).toEqual([label, "loading", "pending"]);
        body?.enable();
        await answer();
        expect([label, mesh?.status, ready.is]).toEqual([label, "active", "resolved"]);
        expect([label, await holds(world, 0)]).toEqual([label, [true]]);
        mesh?.remove();
        // One mesh only: none is left.
        expect([label, await holds(world, 0)]).toEqual([label, [false]]);
        await world.close();
      }
    }
  });

  it("failed fetch", async () => {
    gateLoads();
    const world = await openActorWorld();
    const { body, mesh, ready } = await spawnMesh(world, { __bvhUrl: "/bvh/missing.bin" });
    await answer();
    const failed = "PHYSICS3D:BVH_LOAD_FAILED";
    expect([mesh?.status, ready.is, await holds(world, 0)]).toEqual(["error", failed, [false]]);
    body?.disable();
    body?.enable();
    expect(mesh?.status).toBe("loading");
    await answer();
    expect([mesh?.status, ready.is, await holds(world, 0)]).toEqual(["active", failed, [true]]);
    expect(await ended(mesh?.ready)).toBe(failed);
  });

  it("refused mesh", async () => {
    const { vertices, indices } = ground();
    const bad: [Options, string][] = [
      [NONE, "PHYSICS3D:INVALID_SHAPE"],
      [{}, "PHYSICS3D:INVALID_SHAPE"],
      [{ vertices, indices: new Uint32Array([0, 1, 9]) }, "PHYSICS3D:INVALID_SHAPE"],
      [{ vertices, indices: indices.slice(0, 2) }, "PHYSICS3D:INVALID_MESH_BUFFER"],
    ];
    for (const [options, code] of bad) {
      for (const late of [false, true]) {
        const world = await openActorWorld();
        let mesh: Mesh | undefined;
        let ready = watch(undefined);
        let listening = 0;
        const outcome = await world
          .spawn(() => {
            const body = late ? useBody("fixed") : useRecord();
            if (late) {
              useShape(box(8));
              body.build();
            }
            listening = stopListeners(world);
            mesh = useMesh(options);
            ready = watch(mesh);
          })
          .then(() => "spawned", codeOf);
        await tick();
        expect([late, outcome, world.physics.getBodyCount()]).toEqual([late, code, 0]);
        // The spawn that failed leaves no listener.
        expect([late, stopListeners(world)]).toEqual([late, listening]);
        // A late add throws out of the composable: no handle comes back.
        if (!late) expect([mesh?.status, ready.is]).toEqual(["error", code]);
        await world.close();
      }
    }
  });

  it("unread ready", async () => {
    gateLoads();
    const unhandled: unknown[] = [];
    const listen = (reason: unknown) => void unhandled.push(reason);
    process.on("unhandledRejection", listen);
    try {
      const world = await openActorWorld();
      let failed: Mesh | undefined;
      let refused: Mesh | undefined;
      let dead: Mesh | undefined;
      let lost: Mesh | undefined;
      await world.spawn(() => void (failed = useMesh({ __bvhUrl: "/bvh/missing.bin" })));
      await world.spawn(() => void (refused = useMesh(NONE))).catch(() => undefined);
      const id = await world.spawn(() => void (dead = useMesh(optionsOf("url"))));
      world.engine.destroyEntity(id);
      await answer();
      await world.spawn(() => void (lost = useMesh(optionsOf("big"))));
      await world.close();
      await tick();
      await tick();
      const states = [failed, refused, dead, lost].map((mesh) => mesh?.status);
      expect([states, unhandled]).toEqual([["error", "error", "loading", "error"], []]);
    } finally {
      process.off("unhandledRejection", listen);
    }
  });

  it("ended load", async () => {
    gateLoads();
    for (const form of FORMS) {
      for (const end of ["remove", "abort"] as const) {
        for (const inFactory of [true, false]) {
          // A small mesh has no load after the factory.
          if (form === "small" && !inFactory) continue;
          const world = await openActorWorld();
          const stop = (mesh: Mesh | undefined) => mesh?.[end]();
          const { body, mesh, ready } = await spawnMesh(
            world,
            optionsOf(form),
            inFactory ? stop : undefined,
          );
          if (!inFactory) stop(mesh);
          await answer();
          body?.disable();
          body?.enable();
          await answer();
          const label = `${form} ${end} inFactory=${inFactory}`;
          expect([label, await holds(world, 0), ready.is]).toEqual([label, [false], "pending"]);
          if (end === "abort") expect([label, mesh?.status]).toEqual([label, "error"]);
          // Nothing adds it again, and nothing changes for the caller.
          const { status } = mesh ?? {};
          expect([label, await rebuild(mesh, ground())]).toEqual([label, "resolved"]);
          expect([label, mesh?.status, ready.is]).toEqual([label, status, "pending"]);
          expect([label, await holds(world, 0)]).toEqual([label, [false]]);
          body?.disable();
          body?.enable();
          await answer();
          expect([label, await holds(world, 0)]).toEqual([label, [false]]);
          await world.close();
        }
      }
      // On a mesh in the world `abort()` does nothing.
      const world = await openActorWorld();
      const { mesh, ready } = await spawnMesh(world, optionsOf(form));
      await answer();
      mesh?.abort();
      expect([form, mesh?.status, ready.is]).toEqual([form, "active", "resolved"]);
      expect([form, await holds(world, 0)]).toEqual([form, [true]]);
      await world.close();
    }
  });

  it("reused slot", async () => {
    gateLoads();
    for (const form of SLOW) {
      const world = await openActorWorld();
      let mesh: Mesh | undefined;
      let ready = watch(undefined);
      let listening = 0;
      const id = await world.spawn(() => {
        listening = stopListeners(world);
        mesh = useMesh(optionsOf(form));
        ready = watch(mesh);
      });
      expect([form, stopListeners(world)]).toEqual([form, listening + 1]);
      world.engine.destroyEntity(id);
      await tick();
      expect([form, ready.is]).toEqual([form, "PHYSICS3D:BODY_NOT_FOUND"]);
      expect([form, stopListeners(world)]).toEqual([form, listening]);
      const next: EntityId = await world.spawn(() => void useShape(box(8)));
      expect(entityIndex(next)).toBe(entityIndex(id));
      await answer();
      expect([form, await holds(world, 0, 8)]).toEqual([form, [false, true]]);
      expect([form, await rebuild(mesh, ground(4))]).toEqual([form, "PHYSICS3D:STALE_ENTITY"]);
      expect([form, await holds(world, 4, 8)]).toEqual([form, [false, true]]);
      await world.close();
    }
  });

  it("a faulted stop ends a held load with the engine", async () => {
    gateLoads();
    const world = await openActorWorld();
    let ended = 0;
    let mesh: Mesh | undefined;
    let ready = watch(undefined);
    await world.spawn(() => {
      useRecord();
      mesh = useMesh(optionsOf("big"));
      ready = watch(mesh);
      onDestroy(() => void (ended += 1));
    });
    await world.advance(1);
    world.engine.errors.emit({ level: "fatal", code: "TEST:FATAL", message: "down" });
    await world.close();
    await tick();
    expect([ended, mesh?.status, ready.is]).toEqual([1, "error", "PHYSICS3D:NOT_INITIALIZED"]);
  });

  it("engine ends first", async () => {
    gateLoads();
    const gone = "PHYSICS3D:NOT_INITIALIZED";
    // A released actor and one of a sleeping scene keep their body in the world.
    const states = [
      ["on", true],
      ["released", true],
      ["asleep", true],
      ["off", false],
      ["off released", false],
      ["answered", false],
      ["factory", false],
    ] as const;
    for (const form of SLOW) {
      for (const [state, held] of states) {
        const world = await openActorWorld();
        let body: Body | undefined;
        let mesh: Mesh | undefined;
        let ready = watch(undefined);
        const pool = await world.pooled(() => {
          body = useRecord();
          mesh = useMesh(optionsOf(form));
          ready = watch(mesh);
          if (state === "factory") body.disable();
        });
        const id = pool.acquire();
        if (state.startsWith("off") || state === "answered") body?.disable();
        if (state.endsWith("released")) pool.release(id);
        if (state === "asleep") setEntityDormant(world.engine, id, true);
        await world.advance(1);
        if (state === "answered") await answer();
        expect([form, state, world.physics.hasBody(id)]).toEqual([form, state, held]);
        await world.close();
        await tick();
        const expected = held ? ["error", gone] : ["loading", "pending"];
        expect([form, state, mesh?.status, ready.is]).toEqual([form, state, ...expected]);
        waiting.length = 0;
      }
    }
  });

  it("rebuilt mesh", async () => {
    gateLoads();
    for (const form of FORMS) {
      for (const inFactory of [true, false]) {
        const world = await openActorWorld();
        const cells = cellsOf(form);
        const next = ground(4, cells);
        let body: Body | undefined;
        let mesh: Mesh | undefined;
        let done: Promise<string> | undefined;
        const pool = await world.pooled(() => {
          body = useBody("fixed");
          mesh = useMesh(optionsOf(form));
          // Set before the rebuild, it holds after.
          if (inFactory) mesh?.setMaterial({ restitution: 1 });
          if (inFactory) done = rebuild(mesh, next);
        });
        const id = pool.acquire();
        await answer();
        // Here on a mesh that is in the world already.
        if (!inFactory) mesh?.setMaterial({ restitution: 1 });
        if (!inFactory) done = rebuild(mesh, next);
        const label = `${form} inFactory=${inFactory}`;
        expect([label, await done]).toEqual([label, "resolved"]);
        next.vertices.set(ground(8, cells).vertices);
        const rebuildBody = () => {
          body?.disable();
          body?.enable();
        };
        const check = async (step: string) => {
          await answer();
          const at = `${label} ${step}`;
          const seen = [mesh?.status, await bounces(world, 0, 4, 8)];
          expect([at, ...seen]).toEqual([at, "active", [false, true, false]]);
        };
        await check("rebuilt");
        rebuildBody();
        await check("enabled");
        pool.release(id);
        await world.advance(1);
        pool.acquire();
        await check("reused");
        // Set after, it holds too.
        mesh?.setMaterial({ restitution: 0 });
        rebuildBody();
        await answer();
        const soft = [await bounces(world, 4), await holds(world, 4)];
        expect([label, ...soft]).toEqual([label, [false], [true]]);
        // A refused rebuild keeps the old geometry.
        const refused = await rebuild(mesh, NONE);
        expect([label, refused, mesh?.status]).toEqual([
          label,
          "PHYSICS3D:MESH_REBUILD_FAILED",
          "error",
        ]);
        expect([label, await holds(world, 4)]).toEqual([label, [true]]);
        rebuildBody();
        await answer();
        expect([label, await holds(world, 4)]).toEqual([label, [true]]);
        if (mesh) mesh.enabled = false;
        await rebuild(mesh, ground(4, cells));
        expect([label, mesh?.enabled, await holds(world, 4)]).toEqual([label, false, [false]]);
        rebuildBody();
        await answer();
        expect([label, mesh?.enabled, await holds(world, 4)]).toEqual([label, false, [false]]);
        await world.close();
      }
    }
    // Copied at each call: the arrays of the caller change, the mesh does not.
    for (const cells of [1, cellsOf("big")]) {
      const world = await openActorWorld();
      const [first, second] = [twin(0, cells), twin(20, cells)];
      let body: Body | undefined;
      let mesh: Mesh | undefined;
      await world.spawn(() => {
        body = useBody("fixed");
        mesh = useMesh(first);
        first.spoil();
      });
      const built = async (at: number) => {
        await answer();
        const held = await holds(world, at, at + 4, at + 8);
        expect([cells, at, held]).toEqual([cells, at, [true, false, false]]);
        body?.disable();
        body?.enable();
        await answer();
        expect([cells, at, await holds(world, at, at + 4, at + 8)]).toEqual([cells, at, held]);
      };
      await built(0);
      const done = rebuild(mesh, second);
      second.spoil();
      expect(await done).toBe("resolved");
      await built(20);
      await world.close();
    }
    // The sensor stays. Without it, the same ball rests.
    for (const [sensor, held] of [
      [false, true],
      [true, false],
    ] as const) {
      const world = await openActorWorld();
      let body: Body | undefined;
      let mesh: Mesh | undefined;
      await world.spawn(() => {
        body = useBody("fixed");
        mesh = useMesh({ ...ground(), sensor });
      });
      expect(await rebuild(mesh, ground(4))).toBe("resolved");
      expect([sensor, await holds(world, 4)]).toEqual([sensor, [held]]);
      body?.disable();
      body?.enable();
      expect([sensor, await holds(world, 4)]).toEqual([sensor, [held]]);
      await world.close();
    }
  });

  it("rebuild in a load", async () => {
    gateLoads();
    for (const form of SLOW) {
      const world = await openActorWorld();
      const { mesh, ready } = await spawnMesh(world, optionsOf(form));
      const refused = await rebuild(mesh, NONE);
      expect([form, refused, mesh?.status, ready.is]).toEqual([
        form,
        "PHYSICS3D:MESH_REBUILD_FAILED",
        "loading",
        "pending",
      ]);
      await answer();
      expect([form, mesh?.status, ready.is]).toEqual([form, "active", "resolved"]);
      expect([form, await holds(world, 0)]).toEqual([form, [true]]);
      await world.close();

      for (const off of [false, true]) {
        const other = await openActorWorld();
        const loading = await spawnMesh(other, optionsOf(form));
        loading.mesh?.setMaterial({ restitution: 1 });
        if (off && loading.mesh) loading.mesh.enabled = false;
        const label = `${form} off=${off}`;
        expect([label, await rebuild(loading.mesh, ground(4))]).toEqual([label, "resolved"]);
        expect([label, loading.mesh?.status, loading.ready.is]).toEqual([
          label,
          "active",
          "resolved",
        ]);
        await answer();
        expect([label, await bounces(other, 0, 4)]).toEqual([label, [false, !off]]);
        await other.close();
      }
    }
  });

  it("rebuild off the world", async () => {
    gateLoads();
    const refused = "PHYSICS3D:INVALID_SHAPE";
    const atSpawn = await openActorWorld();
    let early: Mesh | undefined;
    let done: Promise<string> | undefined;
    let ready = watch(undefined);
    const outcome = await atSpawn
      .spawn(() => {
        early = useMesh(ground());
        ready = watch(early);
        done = rebuild(early, NONE);
      })
      .then(() => "spawned", codeOf);
    expect([await done, outcome]).toEqual(["resolved", refused]);
    await tick();
    expect([early?.status, ready.is, atSpawn.physics.getBodyCount()]).toEqual([
      "error",
      refused,
      0,
    ]);

    for (const form of FORMS) {
      const world = await openActorWorld();
      const { id, body, mesh } = await spawnMesh(world, optionsOf(form));
      await answer();
      body?.disable();
      expect([form, await rebuild(mesh, ground(4))]).toEqual([form, "resolved"]);
      expect([form, await holds(world, 0, 4)]).toEqual([form, [false, false]]);
      body?.enable();
      expect([form, mesh?.status, await holds(world, 0, 4)]).toEqual([
        form,
        "active",
        [false, true],
      ]);
      body?.disable();
      expect([form, await rebuild(mesh, NONE)]).toEqual([form, "resolved"]);
      let code = "enabled";
      try {
        body?.enable();
      } catch (err: unknown) {
        code = codeOf(err);
      }
      expect([form, code, mesh?.status, world.physics.hasBody(id)]).toEqual([
        form,
        refused,
        "error",
        false,
      ]);
      await world.close();
    }
  });

  it("changes during load", async () => {
    gateLoads();
    for (const form of SLOW) {
      const world = await openActorWorld();
      let body: Body | undefined;
      let off: Mesh | undefined;
      let bouncy: Mesh | undefined;
      await world.spawn(() => {
        body = useRecord();
        off = useMesh(optionsOf(form, 0));
        bouncy = useMesh(optionsOf(form, 4));
        if (off) off.enabled = false;
      });
      bouncy?.setMaterial({ restitution: 1 });
      await answer();
      const check = async () => {
        expect([form, off?.enabled, await holds(world, 0)]).toEqual([form, false, [false]]);
        expect([form, await bounces(world, 4)]).toEqual([form, [true]]);
      };
      await check();
      body?.disable();
      body?.enable();
      await answer();
      await check();
      if (off) off.enabled = true;
      expect([form, await holds(world, 0)]).toEqual([form, [true]]);
      await world.close();

      // A coefficient the world refuses: the mesh is there with its own, and `ready` tells it.
      const refused = "PHYSICS3D:INVALID_COLLIDER";
      for (const disabled of [false, true]) {
        for (const rebuilt of [false, true]) {
          const other = await openActorWorld();
          const { mesh, ready } = await spawnMesh(other, optionsOf(form));
          mesh?.setMaterial({ friction: Number.NaN });
          if (disabled && mesh) mesh.enabled = false;
          const label = `${form} disabled=${disabled} rebuilt=${rebuilt}`;
          const done = rebuilt ? await rebuild(mesh, ground()) : "no rebuild";
          expect([label, done]).toEqual([label, rebuilt ? "resolved" : "no rebuild"]);
          await answer();
          expect([label, mesh?.status, ready.is]).toEqual([label, "error", refused]);
          mesh?.abort();
          expect([label, await holds(other, 0)]).toEqual([label, [!disabled]]);
          await other.close();
        }
      }
    }
  });

  it("released load", async () => {
    gateLoads();
    for (const form of SLOW) {
      for (const lone of [true, false]) {
        const world = await openActorWorld();
        let mesh: Mesh | undefined;
        let ready = watch(undefined);
        const pool = await world.pooled(() => {
          if (!lone) useBody("fixed");
          mesh = useMesh(optionsOf(form));
          ready = watch(mesh);
        });
        const id = pool.acquire();
        pool.release(id);
        await world.advance(3);
        await answer();
        const label = `${form} lone=${lone}`;
        expect([label, mesh?.status, ready.is]).toEqual([label, "active", "resolved"]);
        expect([label, await holds(world, 0)]).toEqual([label, [false]]);
        const next = pool.acquire();
        await answer();
        expect([label, await holds(world, 0)]).toEqual([label, [true]]);
        // A rebuild on a released actor collides only in the next life too.
        pool.release(next);
        await world.advance(1);
        expect([label, await rebuild(mesh, ground(4))]).toEqual([label, "resolved"]);
        expect([label, await holds(world, 4)]).toEqual([label, [false]]);
        const last = pool.acquire();
        expect([label, await holds(world, 4)]).toEqual([label, [true]]);
        // Removed while released, it stays removed.
        pool.release(last);
        await world.advance(1);
        mesh?.remove();
        pool.acquire();
        expect([label, await holds(world, 4)]).toEqual([label, [false]]);
        await world.close();
      }
    }
  });
});
