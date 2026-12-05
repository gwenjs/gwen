/**
 * `overlapShape` on a real physics3d engine. The scratch the Rust export writes into is
 * allocated by the plugin, so the entities it finds come back as ids.
 */
import { describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab, useEntityId } from "../../src/actor/index.js";
import { defineComponent, Types } from "../../src/index.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics3d/src/augment";
import { Physics3DPlugin } from "../../../physics3d/src/plugin/index";
import { useStaticBody } from "../../../physics3d/src/composables/use-static-body";
import { useBoxCollider } from "../../../physics3d/src/composables/use-box-collider";
import type { Physics3DAPI } from "../../../physics3d/src/types";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const DT = 1 / 60;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const BALL = { type: "sphere", radius: 1 } as const;
const CAP = 16;

const Marker = defineComponent({ name: "Physics3dOverlapMarker", schema: { v: Types.u32 } });
const Prefab = definePrefab([{ def: Marker, defaults: { v: 1 } }]);

const WallActor = defineActor(Prefab, (props: { x: number }): { id: EntityId } => {
  const id = useEntityId();
  useStaticBody();
  useBoxCollider({ w: 1, h: 1, d: 1, layer: "wall", mask: ["wall"], offsetX: props.x });
  return { id };
});

async function withWalls(xs: number[], check: (physics: Physics3DAPI, ids: EntityId[]) => void) {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
  try {
    await handle.engine.use(
      Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 }, layers: { wall: 0 } }),
    );
    await handle.engine.use(WallActor._plugin);
    const ids = xs.map((x) => {
      const api = WallActor._instances.get(WallActor._plugin.spawn({ x }))?.api;
      if (api === undefined) throw new Error("expected an actor instance");
      return api.id;
    });
    await handle.advance(1, DT);
    check(handle.engine.inject("physics3d"), ids);
  } finally {
    await handle.dispose();
  }
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

const ORIGIN = { x: 0, y: 0, z: 0 };

/** Every error the engine publishes from now on, on the engine bus and the plugin bus. */
function recordErrors(engine: RealEngineHandle["engine"]): string[] {
  const seen: string[] = [];
  engine.hooks.hook("engine:error", (payload) => {
    seen.push(`engine:error ${payload.code} ${payload.message}`);
  });
  engine.hooks.hook("plugin:error", (payload) => {
    seen.push(`plugin:error ${payload.pluginName} ${String(payload.error)}`);
  });
  return seen;
}

/** Wrap the bridge allocator and return the pointer of every scratch-sized allocation after this. */
function recordScratchAllocations(bridge: RealEngineHandle["bridge"]): number[] {
  const ptrs: number[] = [];
  const alloc = bridge.allocSharedBuffer.bind(bridge);
  bridge.allocSharedBuffer = (bytes) => {
    const ptr = alloc(bytes);
    if (bytes === CAP * 4) ptrs.push(ptr);
    return ptr;
  };
  return ptrs;
}

describe("physics3d overlapShape on the real engine", () => {
  it("answers the entity whose collider the shape touches, and nothing when none is touched", async () => {
    await withWalls([0, 10], (physics, [near, far]) => {
      expect(physics.overlapShape(ORIGIN, IDENTITY, BALL)).toEqual([near]);
      expect(physics.overlapShape({ x: 10, y: 0, z: 0 }, IDENTITY, BALL)).toEqual([far]);
      expect(physics.overlapShape({ x: 0, y: 50, z: 0 }, IDENTITY, BALL)).toEqual([]);
    });
  });

  it("a second call replaces the first answer", async () => {
    await withWalls([0, 0.5, 10], (physics, [a, b, c]) => {
      expect(physics.overlapShape(ORIGIN, IDENTITY, BALL)).toEqual([a, b]);
      expect(physics.overlapShape({ x: 10, y: 0, z: 0 }, IDENTITY, BALL)).toEqual([c]);
    });
  });

  it("maxResults 0 answers nothing, 2 keeps two of three, and a request above 16 is cut to 16", async () => {
    await withWalls([0, 0.1, 0.2], (physics) => {
      expect(physics.overlapShape(ORIGIN, IDENTITY, BALL, { maxResults: 0 })).toEqual([]);
      expect(physics.overlapShape(ORIGIN, IDENTITY, BALL, { maxResults: 2 })).toHaveLength(2);
    });
    const crowd = Array.from({ length: CAP + 1 }, (_, i) => i * 0.01);
    await withWalls(crowd, (physics) => {
      expect(physics.overlapShape(ORIGIN, IDENTITY, BALL)).toHaveLength(CAP);
      expect(physics.overlapShape(ORIGIN, IDENTITY, BALL, { maxResults: 100 })).toHaveLength(CAP);
    });
  });

  it("the layer and mask filter drops a collider whose bits do not match", async () => {
    await withWalls([0], (physics, [wall]) => {
      expect(physics.overlapShape(ORIGIN, IDENTITY, BALL, { layer: 1, mask: 1 })).toEqual([wall]);
      expect(physics.overlapShape(ORIGIN, IDENTITY, BALL, { layer: 2, mask: 2 })).toEqual([]);
    });
  });

  it("two engines each answer their own entity", async () => {
    const first = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
    const second = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
    try {
      const use = async (handle: typeof first, x: number): Promise<Physics3DAPI> => {
        await handle.engine.use(Physics3DPlugin({ gravity: ORIGIN, layers: { wall: 0 } }));
        await handle.engine.use(WallActor._plugin);
        handle.engine.run(() => WallActor._plugin.spawn({ x }));
        await handle.advance(1, DT);
        return handle.engine.inject("physics3d");
      };
      const a = await use(first, 0);
      const b = await use(second, 10);
      expect(a.overlapShape(ORIGIN, IDENTITY, BALL)).toHaveLength(1);
      expect(b.overlapShape(ORIGIN, IDENTITY, BALL)).toEqual([]);
      expect(b.overlapShape({ x: 10, y: 0, z: 0 }, IDENTITY, BALL)).toHaveLength(1);
    } finally {
      await second.dispose();
      await first.dispose();
    }
  });

  it("teardown frees the scratch the first call allocated, once, with its length, and an engine with no call allocates none", async () => {
    const used = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
    const idle = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
    try {
      const boot = async (handle: RealEngineHandle) => {
        const scratch = recordScratchAllocations(handle.bridge);
        const errors = recordErrors(handle.engine);
        await handle.engine.use(Physics3DPlugin({ gravity: ORIGIN, layers: { wall: 0 } }));
        await handle.engine.use(WallActor._plugin);
        handle.engine.run(() => WallActor._plugin.spawn({ x: 0 }));
        await handle.advance(1, DT);
        return { scratch, errors };
      };
      const a = await boot(used);
      const b = await boot(idle);
      expect(a.scratch).toEqual([]);
      expect(used.engine.inject("physics3d").overlapShape(ORIGIN, IDENTITY, BALL)).toHaveLength(1);
      expect(a.scratch).toHaveLength(1);

      await used.engine.stop();
      await idle.engine.stop();

      // A free that throws inside teardown is reported on the error hooks, not by stop().
      expect([...a.errors, ...b.errors]).toEqual([]);
      expect(b.scratch).toEqual([]);
      const again = caught(() => used.bridge.freeSharedBuffer(a.scratch[0] ?? 0, CAP * 4));
      expect(again).toMatchObject({ code: "CORE:INVALID_SHARED_BUFFER" });
    } finally {
      await idle.dispose();
      await used.dispose();
    }
  });
});
