import { describe, expect, it } from "vitest";
import { GwenError, type GwenErrorPayload } from "@gwenjs/schema";

import { GwenScope } from "../../src/context/scope.js";
import { componentRegistryFor } from "../../src/engine/engine-component-registry.js";
import type { GwenEngine } from "../../src/engine/engine-types.js";
import { setEntityDormant } from "../../src/engine/engine-internals.js";
import { defineComponent, Types } from "../../src/schema.js";
import {
  defineSystem,
  onUpdate,
  useComponentLookup,
  useQuery,
  type ComponentLookup,
} from "../../src/system/index.js";
import { entityGeneration, entityIndex, type EntityId } from "../../src/types/entity.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const Position = defineComponent({
  name: "LookupPosition",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const Velocity = defineComponent({
  name: "LookupVelocity",
  schema: { dx: Types.f32 },
  defaults: { dx: 0 },
});

const Follower = defineComponent({
  name: "LookupFollower",
  schema: { target: Types.entity },
});

type PositionLookup = ComponentLookup<typeof Position>;

const NULL_LANE = 4_294_967_295;
const CHUNK_ROWS = 1024;

async function withEngine(
  maxEntities: number,
  body: (handle: RealEngineHandle) => Promise<void>,
): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** The handle the next wasm query gets. A lookup holds one, so it moves by one while a lookup lives. */
function lowestFree({ engine, bridge }: RealEngineHandle): number {
  const probe = bridge.registerQuery(
    Uint32Array.of(componentRegistryFor(engine).getOrRegister(Position)),
  );
  bridge.releaseQuery(probe);
  return probe;
}

/** Install a system whose only job is to hold a lookup of `Position`. */
async function useHolder(engine: GwenEngine, name: string): Promise<PositionLookup> {
  const box: { lookup?: PositionLookup } = {};
  const holder = defineSystem(name, () => {
    box.lookup = useComponentLookup(Position);
  });
  await engine.use(holder());
  if (box.lookup === undefined) throw new Error("holder setup did not run");
  return box.lookup;
}

function watchErrors(engine: GwenEngine): { events: GwenErrorPayload[]; off: () => void } {
  const events: GwenErrorPayload[] = [];
  const off = engine.errors.on((event) => {
    events.push(event);
  });
  return { events, off };
}

function refOf(id: EntityId): { index: number; generation: number } {
  return { index: entityIndex(id), generation: entityGeneration(id) };
}

function rowOf(lookup: PositionLookup, id: EntityId): number {
  return lookup.locate(entityIndex(id), entityGeneration(id));
}

/** `id` is found and its `x` column holds `x`. Returns the row. */
function seen(lookup: PositionLookup, id: EntityId, x: number): number {
  const row = rowOf(lookup, id);
  expect(row).toBeGreaterThanOrEqual(0);
  expect(lookup.columns.x[row]).toBe(x);
  return row;
}

function spawnPosition(engine: GwenEngine, x: number, y: number): EntityId {
  const id = engine.createEntity();
  engine.addComponent(id, Position, { x, y });
  return id;
}

function spawnMoving(engine: GwenEngine, x: number): EntityId {
  const id = spawnPosition(engine, x, 0);
  engine.addComponent(id, Velocity, { dx: 1 });
  return id;
}

function spawnFollower(engine: GwenEngine, target: EntityId, x: number, y: number): EntityId {
  const id = spawnPosition(engine, x, y);
  engine.addComponent(id, Follower, { target: refOf(target) });
  return id;
}

const STALE_HINT = "Read lookup.columns again after spawning or destroying entities.";

/** The error `lookup.columns` throws, or `undefined` when the read succeeds. */
function staleOf(lookup: PositionLookup): unknown {
  try {
    void lookup.columns;
  } catch (error) {
    return error;
  }
  return undefined;
}

function expectStale(error: unknown): void {
  expect(error).toBeInstanceOf(GwenError);
  if (!(error instanceof GwenError)) return;
  expect(error.code).toBe("CORE:COMPONENT_LOOKUP_STALE");
  expect(error.composable).toBe("useComponentLookup");
  expect(error.hint).toBe(STALE_HINT);
  expect(error.message).toContain("[useComponentLookup()]");
  expect(error.message).toContain(`\nFix: ${STALE_HINT}`);
}

/** Add a `Position` to a new entity outside any chunk loop: it is applied now and moves the storage generation. */
function structuralChange({ engine, bridge }: RealEngineHandle): EntityId {
  const before = bridge.storageGeneration();
  const id = spawnPosition(engine, 5, 5);
  expect(bridge.storageGeneration()).toBeGreaterThan(before);
  return id;
}

/** Every follower copies the position of the entity its `Follower.target` points at. */
function followSystem(name: string) {
  return defineSystem(name, () => {
    const followers = useQuery([Follower, Position]);
    const lookup = useComponentLookup(Position);
    onUpdate(() => {
      for (const chunk of followers) {
        const refs = chunk.get(Follower).target;
        const pos = chunk.get(Position);
        for (let row = 0; row < chunk.count; row += 1) {
          const at = lookup.locate(refs.index[row] ?? NULL_LANE, refs.generation[row] ?? NULL_LANE);
          if (at < 0) continue;
          pos.x[row] = lookup.columns.x[at] ?? NaN;
          pos.y[row] = lookup.columns.y[at] ?? NaN;
        }
      }
    });
  })();
}

/** `(x, y)` of every entity that has a `Follower` and a `Position`, read through chunk columns. */
function followerPositions(engine: GwenEngine): Array<{ x: number; y: number }> {
  const query = engine.run(() => useQuery([Follower, Position]));
  const rows: Array<{ x: number; y: number }> = [];
  for (const chunk of query) {
    const pos = chunk.get(Position);
    for (let row = 0; row < chunk.count; row += 1) {
      rows.push({ x: pos.x[row] ?? NaN, y: pos.y[row] ?? NaN });
    }
  }
  return rows;
}

describe("useComponentLookup on the real chunk store", () => {
  it("1000 followers move to their target through Types.entity and useComponentLookup", async () => {
    await withEngine(2048, async ({ engine, advance }) => {
      const target = spawnPosition(engine, 40, 2);
      for (let n = 0; n < 1000; n += 1) spawnFollower(engine, target, 0, 0);
      await engine.use(followSystem("LookupFollow1000"));

      await advance(1, 1 / 60);

      const rows = followerPositions(engine);
      expect(rows).toHaveLength(1000);
      expect(rows.filter((row) => row.x === 40 && row.y === 2)).toHaveLength(1000);
    });
  });

  it("locate returns -1 for a destroyed target and for an old generation on a recycled index", async () => {
    await withEngine(64, async ({ engine, advance }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      const target = spawnPosition(engine, 40, 2);
      const old = refOf(target);
      seen(lookup, target, 40);
      spawnFollower(engine, target, 3, 4);

      engine.destroyEntity(target);
      expect(rowOf(lookup, target)).toBe(-1);

      const reborn = engine.createEntity();
      expect(entityIndex(reborn)).toBe(old.index);
      expect(entityGeneration(reborn)).not.toBe(old.generation);
      engine.addComponent(reborn, Position, { x: 9, y: 9 });
      expect(rowOf(lookup, target)).toBe(-1);
      seen(lookup, reborn, 9);

      // The follower still points at the old generation: it does not move and nothing is reported.
      const { events, off } = watchErrors(engine);
      try {
        await engine.use(followSystem("LookupFollowDead"));
        await advance(1, 1 / 60);
        expect(followerPositions(engine)).toEqual([{ x: 3, y: 4 }]);
        expect(events).toEqual([]);
      } finally {
        off();
      }
    });
  });

  it("locate returns -1 for a live entity without the component, an index past capacity and the NULL reference", async () => {
    await withEngine(64, async ({ engine }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      const withPosition = spawnPosition(engine, 1, 1);
      const bare = engine.createEntity();
      engine.addComponent(bare, Follower, {});

      seen(lookup, withPosition, 1);
      expect(rowOf(lookup, bare)).toBe(-1);
      expect(lookup.locate(engine.maxEntities, 0)).toBe(-1);
      expect(lookup.locate(engine.maxEntities - 1, 0)).toBe(-1);
      expect(lookup.locate(NULL_LANE, NULL_LANE)).toBe(-1);
      const { index: i, generation: g } = refOf(withPosition);
      const odd = [
        [-1, g],
        [NaN, g],
        [Infinity, g],
        [i + 0.5, g],
        [i, g + 0.5],
        [i, -1],
      ] as const;
      for (const [index, generation] of odd) expect(lookup.locate(index, generation)).toBe(-1);
    });
  });

  // The warning is dev only (`warnPerEntityPath`): the event check is vacuous in prod, the follow check holds in both.
  it("a lookup run emits no CORE:QUERY_PER_ENTITY_PATH", async () => {
    await withEngine(64, async ({ engine, advance }) => {
      const { events, off } = watchErrors(engine);
      try {
        const target = spawnPosition(engine, 7, 8);
        for (let n = 0; n < 3; n += 1) spawnFollower(engine, target, 0, 0);
        await engine.use(followSystem("LookupFollowQuiet"));

        await advance(3, 1 / 60);

        expect(followerPositions(engine)).toEqual(Array(3).fill({ x: 7, y: 8 }));
        expect(events.filter((event) => event.code === "CORE:QUERY_PER_ENTITY_PATH")).toEqual([]);
      } finally {
        off();
      }
    });
  });

  it("locate and columns find rows in the second chunk of an archetype", async () => {
    await withEngine(2048, async ({ engine }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      let lastOfFirst = spawnPosition(engine, 1, 0);
      for (let n = 2; n <= CHUNK_ROWS; n += 1) lastOfFirst = spawnPosition(engine, n, 0);
      const firstOfSecond = spawnPosition(engine, CHUNK_ROWS + 1, 0);

      expect(seen(lookup, firstOfSecond, CHUNK_ROWS + 1)).toBe(0);
      expect(seen(lookup, lastOfFirst, CHUNK_ROWS)).toBe(CHUNK_ROWS - 1);
    });
  });

  it("columns follow the chunk of the last located entity across two archetypes", async () => {
    await withEngine(64, async ({ engine }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      const plain = spawnPosition(engine, 10, 0);
      const moving = spawnMoving(engine, 20);

      const rowPlain = seen(lookup, plain, 10);
      seen(lookup, moving, 20);
      expect(seen(lookup, plain, 10)).toBe(rowPlain);
    });
  });

  it("columns is empty before any hit and after a locate that finds nothing", async () => {
    await withEngine(64, async ({ engine }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      expect(Object.keys(lookup.columns)).toEqual([]);

      expect(lookup.locate(NULL_LANE, NULL_LANE)).toBe(-1);
      expect(Object.keys(lookup.columns)).toEqual([]);

      seen(lookup, spawnPosition(engine, 1, 1), 1);
      expect(Object.keys(lookup.columns).sort()).toEqual(["x", "y"]);
    });
  });

  it("a failed locate keeps the columns of the last successful locate", async () => {
    await withEngine(64, async (handle) => {
      const { engine } = handle;
      const lookup = engine.run(() => useComponentLookup(Position));
      const at = seen(lookup, spawnPosition(engine, 40, 2), 40);

      expect(lookup.locate(NULL_LANE, NULL_LANE)).toBe(-1);

      expect(lookup.columns.x[at]).toBe(40);
      expect(lookup.columns.y[at]).toBe(2);

      if (!__GWEN_DEV__) {
        // Prod compiles the stale guard out: after a structural change the old chunk view still holds the target.
        structuralChange(handle);
        expect(staleOf(lookup)).toBeUndefined();
        expect(lookup.columns.x[at]).toBe(40);
      }
    });
  });

  it("a target that went dormant is not found and is found again when awake", async () => {
    await withEngine(64, async ({ engine, bridge }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      const target = spawnPosition(engine, 40, 2);
      const ref = refOf(target);
      seen(lookup, target, 40);

      setEntityDormant(engine, target, true);
      expect(bridge.isEntityDormant(ref.index, ref.generation)).toBe(true);
      expect(rowOf(lookup, target)).toBe(-1);

      setEntityDormant(engine, target, false);
      expect(bridge.isEntityDormant(ref.index, ref.generation)).toBe(false);
      seen(lookup, target, 40);
    });
  });

  it("locate sees a target that was spawned and moved in an earlier frame", async () => {
    await withEngine(64, async ({ engine, advance }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      const first = engine.createEntity();
      const second = engine.createEntity();
      expect(rowOf(lookup, first)).toBe(-1);

      engine.addComponent(first, Position, { x: 1, y: 0 });
      await advance(1, 1 / 60);
      seen(lookup, first, 1);

      // One row of Position before and after: only the owner changed.
      engine.removeComponent(first, Position);
      engine.addComponent(second, Position, { x: 2, y: 0 });
      await advance(1, 1 / 60);
      expect(rowOf(lookup, first)).toBe(-1);
      seen(lookup, second, 2);
    });
  });

  it("a survivor keeps a correct row and columns after a swap-remove in its chunk", async () => {
    await withEngine(64, async ({ engine }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      const doomed = spawnPosition(engine, 1, 0);
      const middle = spawnPosition(engine, 2, 0);
      const last = spawnPosition(engine, 3, 0);
      expect(seen(lookup, last, 3)).toBe(2);

      engine.destroyEntity(doomed);

      seen(lookup, middle, 2);
      seen(lookup, last, 3);
    });
  });

  it("a rebuild keeps the columns of an untouched chunk and refreshes a chunk that gained a row", async () => {
    await withEngine(64, async ({ engine }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      const plain = spawnPosition(engine, 10, 0);
      spawnMoving(engine, 20);
      const rowPlain = seen(lookup, plain, 10);
      const before = lookup.columns;

      const another = spawnMoving(engine, 30);

      expect(rowOf(lookup, plain)).toBe(rowPlain);
      expect(lookup.columns).toBe(before);
      expect(seen(lookup, another, 30)).toBe(1);
    });
  });

  it("columns follow a chunk that moved up when the chunk before it emptied", async () => {
    await withEngine(64, async ({ engine }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      const plain = spawnPosition(engine, 10, 0);
      const moving = spawnMoving(engine, 20);
      seen(lookup, moving, 20);
      const before = lookup.columns;

      engine.destroyEntity(plain);

      expect(seen(lookup, moving, 20)).toBe(0);
      expect(lookup.columns).not.toBe(before);
    });
  });

  it("columns stay readable after wasm memory grows", async () => {
    await withEngine(64, async ({ engine, bridge }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      const target = spawnPosition(engine, 40, 2);
      const before = seen(lookup, target, 40);

      const memory = bridge.getLinearMemory();
      if (memory === null) throw new Error("wasm memory unavailable");
      const bytes = memory.buffer.byteLength;
      memory.grow(1);
      expect(memory.buffer.byteLength).toBeGreaterThan(bytes);

      expect(seen(lookup, target, 40)).toBe(before);
    });
  });

  it("two engines keep independent lookups for the same component name", async () => {
    await withEngine(64, async (one) => {
      await withEngine(64, async (two) => {
        const first = spawnPosition(one.engine, 1, 1);
        const second = spawnPosition(two.engine, 2, 2);
        expect(refOf(first)).toEqual(refOf(second));
        const lookupOne = one.engine.run(() => useComponentLookup(Position));
        const lookupTwo = two.engine.run(() => useComponentLookup(Position));

        const rowOne = seen(lookupOne, first, 1);
        seen(lookupTwo, second, 2);

        two.engine.destroyEntity(second);
        expect(rowOf(lookupTwo, second)).toBe(-1);
        expect(rowOf(lookupOne, first)).toBe(rowOne);
      });
    });
  });

  it("a second definition with the same name and other lanes throws CORE:COMPONENT_LAYOUT_INVALID", async () => {
    await withEngine(64, async ({ engine }) => {
      const Narrow = defineComponent({
        name: "LookupPosition",
        schema: { x: Types.f32 },
        defaults: { x: 0 },
      });
      engine.run(() => useComponentLookup(Position));

      expect(() => engine.run(() => useComponentLookup(Narrow))).toThrow(
        expect.objectContaining({
          code: "CORE:COMPONENT_LAYOUT_INVALID",
          message: expect.stringContaining("Component layout invalid: LookupPosition."),
        }),
      );
    });
  });

  it("two lookups of one component share the index", async () => {
    await withEngine(64, async (handle) => {
      const { engine } = handle;
      const base = lowestFree(handle);
      const plain = spawnPosition(engine, 10, 0);
      const moving = spawnMoving(engine, 20);
      const lookupA = engine.run(() => useComponentLookup(Position));
      const lookupB = engine.run(() => useComponentLookup(Position));

      // One wasm query is held by the two lookups.
      expect(lowestFree(handle)).toBe(base + 1);

      // Each lookup keeps its own cursor over the shared index.
      seen(lookupA, plain, 10);
      seen(lookupB, moving, 20);
      expect(lookupA.columns.x[0]).toBe(10);
    });
  });

  it("the wasm query of a lookup is released with the system that created it", async () => {
    await withEngine(64, async (handle) => {
      const { engine } = handle;
      const base = lowestFree(handle);
      const lookup = await useHolder(engine, "LookupHolder");
      const target = spawnPosition(engine, 40, 2);
      seen(lookup, target, 40);
      expect(lowestFree(handle)).toBe(base + 1);

      await engine.unuse("LookupHolder");

      expect(lowestFree(handle)).toBe(base);
      // A lookup kept after its system was torn down finds nothing.
      expect(rowOf(lookup, target)).toBe(-1);
    });
  });

  it("engine.stop frees the wasm query of a lookup and a later teardown does not free it twice", async () => {
    await withEngine(64, async (handle) => {
      const { engine, bridge } = handle;
      const base = lowestFree(handle);
      const typeId = componentRegistryFor(engine).getOrRegister(Position);
      const scope = new GwenScope(engine, { type: "system", name: "LookupScopeLate" });
      const lookup = scope.run(() => engine.run(() => useComponentLookup(Position)));
      seen(lookup, spawnPosition(engine, 40, 2), 40);

      await engine.stop();
      const first = bridge.registerQuery(Uint32Array.of(typeId));
      expect(first).toBe(base);

      scope.dispose();
      const second = bridge.registerQuery(Uint32Array.of(typeId));
      expect(second).toBe(base + 1);
      bridge.releaseQuery(first);
      bridge.releaseQuery(second);
    });
  });

  it("locate after the bridge is disposed throws CORE:ENGINE_DISPOSED", async () => {
    await withEngine(64, async ({ engine, bridge }) => {
      const lookup = engine.run(() => useComponentLookup(Position));
      const target = spawnPosition(engine, 40, 2);
      seen(lookup, target, 40);

      bridge.dispose();

      expect(() => rowOf(lookup, target)).toThrow(
        expect.objectContaining({
          code: "CORE:ENGINE_DISPOSED",
          message: expect.stringContaining("The WASM bridge was disposed by engine.stop()."),
        }),
      );
      // engine.stop still frees the lookup without touching wasm.
      await expect(engine.stop()).resolves.toBeUndefined();
    });
  });

  it("a lookup created after the last one was released works again", async () => {
    await withEngine(64, async ({ engine }) => {
      const target = spawnPosition(engine, 40, 2);
      seen(await useHolder(engine, "LookupHolderFirst"), target, 40);
      await engine.unuse("LookupHolderFirst");

      seen(await useHolder(engine, "LookupHolderSecond"), target, 40);
    });
  });

  it("a lookup keeps its wasm query until its last user is released", async () => {
    await withEngine(64, async (handle) => {
      const { engine } = handle;
      const base = lowestFree(handle);
      await useHolder(engine, "LookupHolderA");
      const lookupB = await useHolder(engine, "LookupHolderB");
      const target = spawnPosition(engine, 40, 2);

      await engine.unuse("LookupHolderA");
      expect(lowestFree(handle)).toBe(base + 1);
      seen(lookupB, target, 40);

      await engine.unuse("LookupHolderB");
      expect(lowestFree(handle)).toBe(base);
    });
  });

  it.runIf(__GWEN_DEV__)(
    "reading columns after a structural flush throws CORE:COMPONENT_LOOKUP_STALE in dev",
    async () => {
      await withEngine(64, async (handle) => {
        const { engine } = handle;
        const lookup = engine.run(() => useComponentLookup(Position));
        const target = spawnPosition(engine, 40, 2);
        seen(lookup, target, 40);

        structuralChange(handle);

        expectStale(staleOf(lookup));
      });
    },
  );

  it.runIf(__GWEN_DEV__)(
    "columns stay valid while structural changes wait in an open chunk loop",
    async () => {
      await withEngine(64, async ({ engine, advance }) => {
        const target = spawnPosition(engine, 40, 2);
        spawnFollower(engine, target, 0, 0);
        const spare = engine.createEntity();
        const box: { lookup?: PositionLookup } = {};
        const inLoop: Array<{ error: unknown; x: number | undefined }> = [];
        const rows: number[] = [];
        const reader = defineSystem("LookupOpenLoop", () => {
          const followers = useQuery([Follower, Position]);
          const lookup = useComponentLookup(Position);
          box.lookup = lookup;
          onUpdate(() => {
            for (const chunk of followers) {
              const refs = chunk.get(Follower).target;
              for (let row = 0; row < chunk.count; row += 1) {
                const at = lookup.locate(
                  refs.index[row] ?? NULL_LANE,
                  refs.generation[row] ?? NULL_LANE,
                );
                rows.push(at);
                // Queued until the loop closes: the storage generation does not move yet.
                engine.addComponent(spare, Position, { x: 1, y: 1 });
                inLoop.push({ error: staleOf(lookup), x: lookup.columns.x[at] });
              }
            }
          });
        })();
        await engine.use(reader);

        await advance(1, 1 / 60);

        expect(rows).toHaveLength(1);
        expect(inLoop).toEqual([{ error: undefined, x: 40 }]);
        const lookup = box.lookup;
        if (lookup === undefined) throw new Error("reader setup did not run");
        // The loop closed and the queued add was applied after the last locate.
        expectStale(staleOf(lookup));
        seen(lookup, spare, 1);
      });
    },
  );

  it.runIf(__GWEN_DEV__)(
    "locate after a flush refreshes the guard so columns can be read again",
    async () => {
      await withEngine(64, async (handle) => {
        const { engine } = handle;
        const lookup = engine.run(() => useComponentLookup(Position));
        const target = spawnPosition(engine, 40, 2);
        seen(lookup, target, 40);
        structuralChange(handle);
        expectStale(staleOf(lookup));

        seen(lookup, target, 40);

        expect(staleOf(lookup)).toBeUndefined();
      });
    },
  );

  it.runIf(__GWEN_DEV__)(
    "a dormancy toggle between locate and columns is a structural change",
    async () => {
      await withEngine(64, async ({ engine, bridge }) => {
        const lookup = engine.run(() => useComponentLookup(Position));
        const target = spawnPosition(engine, 40, 2);
        seen(lookup, target, 40);
        const before = bridge.storageGeneration();

        setEntityDormant(engine, target, true);

        expect(bridge.storageGeneration()).toBeGreaterThan(before);
        expectStale(staleOf(lookup));
      });
    },
  );

  it.runIf(__GWEN_DEV__)(
    "a failed locate after a structural change keeps columns stale",
    async () => {
      await withEngine(64, async (handle) => {
        const { engine } = handle;
        const lookup = engine.run(() => useComponentLookup(Position));
        const fresh = engine.run(() => useComponentLookup(Position));
        const target = spawnPosition(engine, 40, 2);
        const doomed = spawnPosition(engine, 7, 7);
        seen(lookup, target, 40);
        engine.destroyEntity(doomed);

        // A locate that finds nothing captures nothing.
        expect(rowOf(lookup, doomed)).toBe(-1);
        expectStale(staleOf(lookup));

        // A lookup with no hit yet has nothing to compare: it reads an empty record, never throws.
        expect(fresh.locate(NULL_LANE, NULL_LANE)).toBe(-1);
        expect(staleOf(fresh)).toBeUndefined();
        expect(Object.keys(fresh.columns)).toEqual([]);

        seen(lookup, target, 40);
        expect(staleOf(lookup)).toBeUndefined();
      });
    },
  );

  it.runIf(__GWEN_DEV__)("two lookups of one component are guarded independently", async () => {
    await withEngine(64, async (handle) => {
      const { engine } = handle;
      const first = engine.run(() => useComponentLookup(Position));
      const second = engine.run(() => useComponentLookup(Position));
      const target = spawnPosition(engine, 40, 2);
      seen(first, target, 40);

      const spare = structuralChange(handle);
      seen(second, spare, 5);

      expectStale(staleOf(first));
      expect(staleOf(second)).toBeUndefined();
      expect(second.columns.x[seen(second, target, 40)]).toBe(40);
    });
  });
});
