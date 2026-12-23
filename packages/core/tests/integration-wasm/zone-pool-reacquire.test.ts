/** On real wasm, a zone unload gives back only the pooled actors it still holds, not a later life of their slot. */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import { startScenes } from "../../src/bootstrap.js";
import { useQuery } from "../../src/system/index";
import { defineScene } from "../../src/scene-entry.js";
import { defineZone, useZones } from "../../src/zone-entry.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useChildren,
} from "../../src/actor/index";
import type { ActorPool, ActorPoolDefinition } from "../../src/actor/index";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const Hp = defineComponent({ name: "ZonePoolReacquireHp", schema: { value: Types.f32 } });
const prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

type Zone = ReturnType<typeof defineZone>;

/** The definitions one test shares between its engines: a pool of one rock, and a way to drop it at once. */
function rocks(name: string) {
  const Rock = defineActor(`${name}-rock`, prefab, () => {});
  const Pool = defineActorPool(Rock, { size: 1 });
  // A release is queued to the end of the frame. A pooled child of a despawned parent goes back at once.
  const Parent = defineActor(`${name}-parent`, prefab, (props: { child: EntityId }) => {
    useChildren().adopt({
      entityId: props.child,
      api: undefined,
      moveTo() {},
      despawn() {},
    });
  });
  /** The ids the zone setups acquired, in order. */
  const acquired: EntityId[] = [];
  const acquire = (): void => void acquired.push(useActorPool(Pool).acquire());
  const releaseNow = (): void => {
    const child = acquired.at(-1);
    if (child === undefined) throw new Error("nothing was acquired");
    const parents = useActor(Parent);
    parents.despawn(parents.spawn({ child }));
  };
  const zone = (suffix: string, x: number, setup: () => void): Zone =>
    defineZone(`${name}-${suffix}`, { area: { x, y: 0, width: 10, height: 10 }, setup });
  const usesParent = (): void => void useActor(Parent);
  return { Pool, acquired, acquire, releaseNow, zone, usesParent };
}

interface World {
  handle: RealEngineHandle;
  pool: ActorPool<void, void>;
  zones: ReturnType<typeof useZones>;
  focus: { x: number; y: number };
}

/** Run `body` with a fresh engine per name, then dispose each engine. */
async function withEngines(
  count: number,
  body: (handles: readonly RealEngineHandle[]) => Promise<void>,
): Promise<void> {
  const handles: RealEngineHandle[] = [];
  try {
    for (let i = 0; i < count; i += 1) {
      handles.push(await createRealEngine({ variant: "light", maxEntities: 64 }));
    }
    await body(handles);
  } finally {
    for (const handle of handles) await handle.dispose();
  }
}

/** A started scene that streams `zones` around a focus at the origin, with the first zone loaded. */
async function startWorld(
  handle: RealEngineHandle,
  name: string,
  Pool: ActorPoolDefinition<void, void>,
  zones: readonly Zone[],
  uses: () => void,
): Promise<World> {
  const focus = { x: 0, y: 0 };
  let pool: ActorPool<void, void> | undefined;
  let streamer: ReturnType<typeof useZones> | undefined;
  const Scene = defineScene(`${name}-world`, () => {
    pool = useActorPool(Pool);
    uses();
    streamer = useZones(zones, { focus: () => focus, loadDistance: 50 });
  });
  await handle.advance(0, STEP);
  await startScenes(handle.engine, (registry) => void registry.register(Scene), Scene.sceneName);
  if (pool === undefined || streamer === undefined) throw new Error("the scene did not build");
  await handle.advance(4, STEP);
  return { handle, pool, zones: streamer, focus };
}

/** Move the focus away, which unloads every zone that is not pinned. */
async function leave(world: World): Promise<void> {
  world.focus.x = 5000;
  await world.handle.advance(6, STEP);
}

/** The rocks a query over the rock component counts. */
function live(handle: RealEngineHandle): number {
  const query = handle.engine.run(() => useQuery([Hp]));
  let count = 0;
  for (const chunk of query) count += chunk.count;
  return count;
}

const held = (world: World) => ({ active: world.pool.stats().active, live: live(world.handle) });

describe("a zone unload and a pool slot taken again", () => {
  it("keeps the actor the scene acquired again when the zone unloads", async () => {
    await withEngines(2, async ([first, second]) => {
      if (first === undefined || second === undefined) throw new Error("two engines are needed");
      const { Pool, acquired, acquire, zone } = rocks("zpr-a1");
      const zones = [zone("zone", 0, acquire)];
      const taken = await startWorld(first, "zpr-a1-first", Pool, zones, () => {});
      // The same ids live on a second engine, whose zone keeps its rock.
      const untouched = await startWorld(second, "zpr-a1-second", Pool, zones, () => {});
      const id = acquired[0];
      if (id === undefined) throw new Error("the zone acquired nothing");
      taken.pool.release(id);
      await first.advance(2, STEP);
      const again = first.engine.run(() => taken.pool.acquire());
      await leave(taken);
      await leave(untouched);
      expect({ sameSlot: again === id, taken: held(taken), untouched: held(untouched) }).toEqual({
        sameSlot: true,
        taken: { active: 1, live: 1 },
        untouched: { active: 0, live: 0 },
      });
    });
  });

  it("gives back once a slot its setup released and acquired again", async () => {
    await withEngines(2, async ([first, second]) => {
      if (first === undefined || second === undefined) throw new Error("two engines are needed");

      // Case 1: a listener takes the slot again during the unload, and keeps it.
      const kept = rocks("zpr-a3-kept");
      const keptZone = kept.zone("zone", 0, () => {
        kept.acquire();
        kept.releaseNow();
        kept.acquire();
      });
      const unloaded = await startWorld(
        first,
        "zpr-a3-kept",
        kept.Pool,
        [keptZone],
        kept.usesParent,
      );
      let releases = 0;
      unloaded.pool.hooks.hook("pool:release", () => {
        releases += 1;
        if (releases === 1) unloaded.pool.acquire();
      });
      await leave(unloaded);

      // Case 2: the setup takes the slot again from a `pool:release` listener.
      const listened = rocks("zpr-a3-listened");
      let again: ActorPool<void, void> | undefined;
      const listenedZone = listened.zone("zone", 0, () => {
        const pool = useActorPool(listened.Pool);
        const off = pool.hooks.hook("pool:release", () => {
          off();
          again = pool;
          listened.acquire();
        });
        listened.acquire();
        listened.releaseNow();
      });
      const reentered = await startWorld(
        second,
        "zpr-a3-listened",
        listened.Pool,
        [listenedZone],
        listened.usesParent,
      );
      const loaded = reentered.pool.stats().active;
      await leave(reentered);

      expect({
        kept: { releases, ...held(unloaded) },
        listened: { reacquired: again !== undefined, loaded, ...held(reentered) },
      }).toEqual({
        kept: { releases: 1, active: 1, live: 1 },
        listened: { reacquired: true, loaded: 1, active: 0, live: 0 },
      });
    });
  });

  it("a zone unload leaves the actor a second zone acquired on the same slot", async () => {
    await withEngines(1, async ([handle]) => {
      if (handle === undefined) throw new Error("an engine is needed");
      const { Pool, acquired, acquire, zone } = rocks("zpr-a4");
      const near = zone("near", 0, acquire);
      const far = zone("far", 1000, acquire);
      const world = await startWorld(handle, "zpr-a4", Pool, [near, far], () => {});
      const id = acquired[0];
      if (id === undefined) throw new Error("the first zone acquired nothing");
      world.pool.release(id);
      await handle.advance(2, STEP);
      void world.zones.pin(far.zoneName);
      await handle.advance(4, STEP);
      await leave(world);
      const firstUnloaded = { status: world.zones.status(near.zoneName), ...held(world) };
      world.zones.unpin(far.zoneName);
      await handle.advance(6, STEP);
      expect({ sameSlot: acquired[1] === id, firstUnloaded, bothUnloaded: held(world) }).toEqual({
        sameSlot: true,
        firstUnloaded: { status: "unloaded", active: 1, live: 1 },
        bothUnloaded: { active: 0, live: 0 },
      });
    });
  });

  it("forgets a slot its setup released and did not acquire again", async () => {
    await withEngines(1, async ([handle]) => {
      if (handle === undefined) throw new Error("an engine is needed");
      const { Pool, acquired, acquire, releaseNow, zone, usesParent } = rocks("zpr-a5");
      const dropped = zone("zone", 0, () => {
        acquire();
        releaseNow();
      });
      const world = await startWorld(handle, "zpr-a5", Pool, [dropped], usesParent);
      const loaded = world.pool.stats().active;
      const again = handle.engine.run(() => world.pool.acquire());
      await leave(world);
      expect({ loaded, sameSlot: again === acquired[0], ...held(world) }).toEqual({
        loaded: 0,
        sameSlot: true,
        active: 1,
        live: 1,
      });
    });
  });
});
