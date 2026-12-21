/** On real wasm, a zone unload gives its pooled actors back to their pool, and a despawned one frees its slot. */
import { describe, expect, it } from "vitest";
import type { GwenErrorPayload } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import { isEntityDormant } from "../../src/index";
import { startScenes } from "../../src/bootstrap.js";
import { useQuery } from "../../src/system/index";
import { defineScene } from "../../src/scene-entry.js";
import { defineZone, useZones } from "../../src/zone-entry.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  onRelease,
  useActor,
  useActorPool,
  useEntityId,
} from "../../src/actor/index";
import type { ActorDefinition, ActorPool } from "../../src/actor/index";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const Hp = defineComponent({ name: "ZonePoolGiveBackHp", schema: { value: Types.f32 } });
const prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

/** What the rock callbacks and the pool hooks saw, plus the errors of the bus. */
interface Seen {
  released: EntityId[];
  destroyed: number;
  poolReleases: EntityId[];
  errors: GwenErrorPayload[];
}

interface World {
  handle: RealEngineHandle;
  pool: ActorPool<void, void>;
  /** The actor the pool holds. */
  rock: ActorDefinition<void, void>;
  focus: { x: number; y: number };
  seen: Seen;
  /** The ids the zone setup acquired, in order. */
  acquired: EntityId[];
}

/** Run `body` on a scene with one zone whose setup acquires `count` rocks of a 4-slot pool, then dispose the engine. */
async function withWorld(
  name: string,
  count: number,
  body: (world: World) => Promise<void>,
  failOnFirst = false,
): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(await buildWorld(handle, name, count, failOnFirst));
  } finally {
    await handle.dispose();
  }
}

async function buildWorld(
  handle: RealEngineHandle,
  name: string,
  count: number,
  failOnFirst: boolean,
): Promise<World> {
  const seen: Seen = { released: [], destroyed: 0, poolReleases: [], errors: [] };
  const acquired: EntityId[] = [];
  const focus = { x: 0, y: 0 };
  const Rock = defineActor(`${name}-rock`, prefab, () => {
    const self = useEntityId();
    onRelease(() => {
      seen.released.push(self);
      if (failOnFirst && self === acquired[0]) throw new Error("rock release failed");
    });
    onDestroy(() => void (seen.destroyed += 1));
  });
  const Pool = defineActorPool(Rock, { size: 4 });
  let pool: ActorPool<void, void> | undefined;
  const Zone = defineZone(`${name}-zone`, {
    area: { x: 0, y: 0, width: 10, height: 10 },
    setup() {
      for (let i = 0; i < count; i += 1) {
        const id = pool?.acquire();
        if (id !== undefined) acquired.push(id);
      }
    },
  });
  const World = defineScene(`${name}-world`, () => {
    pool = useActorPool(Pool);
    useZones([Zone], { focus: () => focus, loadDistance: 50 });
  });
  handle.engine.errors.on((event) => void seen.errors.push(event));
  await handle.advance(0, STEP);
  await startScenes(handle.engine, (registry) => void registry.register(World), World.sceneName);
  if (pool === undefined) throw new Error("the world scene did not build");
  pool.hooks.hook("pool:release", ({ id }) => void seen.poolReleases.push(id));
  return { handle, pool, rock: Rock, focus, seen, acquired };
}

/** The rocks a query over the rock component counts. */
function live(handle: RealEngineHandle): number {
  const query = handle.engine.run(() => useQuery([Hp]));
  let count = 0;
  for (const chunk of query) count += chunk.count;
  return count;
}

describe("a zone unload and the pool of the actors its setup acquired", () => {
  it("a zone unload gives back the pool slots its setup acquired", async () => {
    await withWorld("zpgb-a1", 2, async ({ handle, pool, focus, seen, acquired }) => {
      await handle.advance(4, STEP);
      const loaded = { active: pool.stats().active, live: live(handle) };
      focus.x = 5000;
      await handle.advance(6, STEP);
      const { engine } = handle;
      expect({
        loaded,
        active: pool.stats().active,
        live: live(handle),
        alive: acquired.map((id) => engine.isAlive(id)),
        dormant: acquired.map((id) => isEntityDormant(engine, id)),
        poolReleases: seen.poolReleases.length,
        released: seen.released.length,
        destroyed: seen.destroyed,
      }).toEqual({
        loaded: { active: 2, live: 2 },
        active: 0,
        live: 0,
        alive: [true, true],
        dormant: [true, true],
        poolReleases: 2,
        released: 2,
        destroyed: 0,
      });
    });
  });

  it("three load/unload round trips keep 2 live rocks and a pool at 0 active after each unload", async () => {
    await withWorld("zpgb-a2", 2, async ({ handle, pool, focus, seen }) => {
      const loaded: number[] = [];
      const active: number[] = [];
      for (let trip = 0; trip < 3; trip += 1) {
        focus.x = 0;
        await handle.advance(4, STEP);
        loaded.push(live(handle));
        focus.x = 5000;
        await handle.advance(6, STEP);
        active.push(pool.stats().active);
      }
      expect({ loaded, active, errors: seen.errors.map((event) => event.code) }).toEqual({
        loaded: [2, 2, 2],
        active: [0, 0, 0],
        errors: [],
      });
    });
  });

  it("a give-back that throws is reported as ZONE_UNLOAD_FAILED and the other rock is still given back", async () => {
    await withWorld(
      "zpgb-a3",
      2,
      async ({ handle, pool, focus, seen }) => {
        await handle.advance(4, STEP);
        focus.x = 5000;
        await handle.advance(6, STEP);
        expect({
          failures: seen.errors.filter((event) => event.code === "CORE:ZONE_UNLOAD_FAILED").length,
          released: seen.released.length,
          poolReleases: seen.poolReleases.length,
          active: pool.stats().active,
        }).toEqual({ failures: 1, released: 2, poolReleases: 2, active: 0 });
      },
      true,
    );
  });
});

describe("a pooled actor despawned by another path", () => {
  it("a despawned active pooled actor frees its slot", async () => {
    await withWorld("zpgb-a4", 0, async ({ handle, pool, rock, seen }) => {
      const { engine } = handle;
      const id = engine.run(() => pool.acquire());
      const before = pool.stats().active;
      engine.run(() => useActor(rock).despawn(id));
      const after = pool.stats().active;
      engine.run(() => pool.acquire());
      expect({ before, after, poolReleases: seen.poolReleases.length }).toEqual({
        before: 1,
        after: 0,
        poolReleases: 0,
      });
    });
  });
});
