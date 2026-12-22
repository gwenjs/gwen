/**
 * A reused pooled actor starts from a fresh pose and a 2D local scale of `1,1`, before `onReset`.
 * `worldRaw.scaleX` is always 1, so the scale is read on the world position of a child at local
 * (10, 5). Real WASM, public API only.
 */
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/types/entity.js";
import type { ActorDefinition } from "../../src/actor/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onReset,
  useActor,
  useActorPool,
  useEntityId,
  useTransform,
} from "../../src/actor/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
/** A fixed rate: the history is committed from the start. The default, 0, commits none here. */
const COMMITS = 60;

const Stats = defineComponent({
  name: "PoolFreshStats",
  schema: { hp: Types.f32, ammo: Types.f32 },
  defaults: { hp: 100, ammo: 6 },
});

interface Start {
  x: number;
  y: number;
  r?: number;
  hp?: number;
  /** Applied by the factory, so only by the first life of a slot. */
  scale?: number;
}

const Placed = definePrefab([Stats], {
  init: (p: Start, set) => {
    if (p.hp !== undefined) set(Stats, { hp: p.hp });
    set.at(p.x, p.y, p.r ?? 0);
  },
});
const NoInit = definePrefab([Stats]);
const NoAt = definePrefab([Stats], { init: (_p: Start, set) => set(Stats, { hp: 1 }) });

const LIFE_1: Start = { x: 10, y: 10, scale: 3 };
const LIFE_2: Start = { x: 700, y: 50 };

interface Attach {
  readonly parent: EntityId;
  bind(read: () => string): void;
}

/** Not owned by its parent, so a release of the parent keeps it. */
const Child = defineActor("pool-fresh-child", definePrefab([Stats]), (p: Attach) => {
  const t = useTransform();
  t.setParent(p.parent);
  t.setPosition(10, 5);
  p.bind(() => `${t.worldRaw.x},${t.worldRaw.y}`);
});

/** Adds a child to `parent` and returns the read of its world position. */
function childOf(handle: RealEngineHandle, parent: EntityId): () => string {
  let read = (): string => "no child";
  handle.engine.run(() =>
    useActor(Child).spawn({
      parent,
      bind: (next) => {
        read = next;
      },
    }),
  );
  return read;
}

/** Boots a real engine with the child actor, runs `body`, disposes the engine in `finally`. */
async function withEngine(
  body: (handle: RealEngineHandle) => Promise<void>,
  physicsHz?: number,
): Promise<void> {
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    ...(physicsHz === undefined ? {} : { physicsHz }),
  });
  try {
    await handle.engine.use(Child._plugin);
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** The factory: it places the node from the props and scales it only when they ask. */
function placeAndScale(p: Start): void {
  const t = useTransform();
  t.setPosition(p.x, p.y);
  if (p.scale !== undefined) t.scaleTo(p.scale);
}

/** Installs a pool of one slot of `actor` on `handle`. */
async function poolOfOne(handle: RealEngineHandle, actor: ActorDefinition<Start, void>) {
  await handle.engine.use(actor._plugin);
  const Pool = defineActorPool(actor, { size: 1 });
  await handle.engine.use(Pool.plugin);
  return handle.engine.run(() => useActorPool(Pool));
}

/** The child of the slot in its first life, then after a release and a second acquire. */
async function childOverTwoLives(
  handle: RealEngineHandle,
  actor: ActorDefinition<Start, void>,
  first: Start,
) {
  const pool = await poolOfOne(handle, actor);
  const id = pool.acquire(first);
  const read = childOf(handle, id);
  await handle.advance(1, STEP);
  const before = read();
  pool.release(id);
  await handle.advance(1, STEP);
  const reused = pool.acquire(LIFE_2) === id;
  await handle.advance(1, STEP);
  return { reused, before, after: read() };
}

/** What `onReset` reads in the second and third life of a pool of one slot. */
async function posesAtReset(name: string, physicsHz: number) {
  const seen: string[] = [];
  let reused = 0;
  await withEngine(async (handle) => {
    const A = defineActor(name, Placed, () => {
      const t = useTransform();
      onReset(() => seen.push(`${t.worldRaw.x},${t.worldRaw.y}`));
    });
    await handle.engine.use(A._plugin);
    const Pool = defineActorPool(A, { size: 1 });
    await handle.engine.use(Pool.plugin);
    const pool = handle.engine.run(() => useActorPool(Pool));
    const id = pool.acquire({ x: 10, y: 10 });
    for (const next of [LIFE_2, { x: -20, y: 30 }]) {
      await handle.advance(1, STEP);
      pool.release(id);
      await handle.advance(1, STEP);
      if (pool.acquire(next) === id) reused += 1;
    }
  }, physicsHz);
  return { reused, seen };
}

it("onReset of each reused life reads the set.at pose of its acquire", async () => {
  expect(await posesAtReset("pool-fresh-pose", COMMITS)).toEqual({
    reused: 2,
    seen: ["700,50", "-20,30"],
  });
});

it("onReset reads the new pose before the first history commit", async () => {
  expect(await posesAtReset("pool-fresh-pose-no-commit", 0)).toEqual({
    reused: 2,
    seen: ["700,50", "-20,30"],
  });
});

it("a reuse puts the 2D local scale back to 1", () =>
  withEngine(async (handle) => {
    const Scaled = defineActor("pool-fresh-scaled", Placed, placeAndScale);
    const Unscaled = defineActor("pool-fresh-unscaled", Placed, placeAndScale);
    const scaled = await childOverTwoLives(handle, Scaled, LIFE_1);
    const unscaled = await childOverTwoLives(handle, Unscaled, { x: 10, y: 10 });
    expect({ scaled, unscaled }).toEqual({
      scaled: { reused: true, before: "40,25", after: "710,55" },
      unscaled: { reused: true, before: "20,15", after: "710,55" },
    });
  }, COMMITS));

it("a reuse with no init puts the 2D local scale back to 1", () =>
  withEngine(async (handle) => {
    const Bare = defineActor("pool-fresh-no-init", NoInit, placeAndScale);
    const Still = defineActor("pool-fresh-no-at", NoAt, placeAndScale);
    const noInit = await childOverTwoLives(handle, Bare, LIFE_1);
    const noAt = await childOverTwoLives(handle, Still, LIFE_1);
    // No `set.at`: the node stays at the pose of life 1.
    const kept = { reused: true, before: "40,25", after: "20,15" };
    expect({ noInit, noAt }).toEqual({ noInit: kept, noAt: kept });
  }));

it("a reuse gives the same rows, pose and scale as a fresh spawn", () =>
  withEngine(async (handle) => {
    const poses = new Map<EntityId, () => string>();
    const A = defineActor("pool-fresh-spawn", Placed, (p: Start) => {
      const t = useTransform();
      if (p.scale !== undefined) t.scaleTo(p.scale);
      poses.set(useEntityId(), () => {
        const { x, y, rotation } = t.worldRaw;
        return `${x},${y} r=${rotation}`;
      });
    });
    await handle.engine.use(A._plugin);
    const Pool = defineActorPool(A, { size: 1 });
    await handle.engine.use(Pool.plugin);
    const pool = handle.engine.run(() => useActorPool(Pool));
    const id = pool.acquire({ ...LIFE_1, r: 1.2, hp: 5 });
    const child = childOf(handle, id);
    await handle.advance(1, STEP);
    handle.engine.addComponent(id, Stats, { hp: 1, ammo: 0 });
    pool.release(id);
    await handle.advance(1, STEP);

    const next: Start = { ...LIFE_2, r: 0.5, hp: 80 };
    const again = pool.acquire(next);
    const fresh = handle.engine.run(() => useActor(A).spawn(next));
    const freshChild = childOf(handle, fresh);
    await handle.advance(1, STEP);
    const state = (of: EntityId, childRead: () => string) => ({
      row: { ...handle.engine.getComponent(of, Stats) },
      pose: poses.get(of)?.(),
      child: childRead(),
    });
    expect({ reused: again === id, state: state(id, child) }).toEqual({
      reused: true,
      state: state(fresh, freshChild),
    });
  }, COMMITS));

it("a reuse on one engine leaves the pooled actor of another engine untouched", () =>
  withEngine((one) =>
    withEngine(async (two) => {
      const A = defineActor("pool-fresh-two-engines", Placed, placeAndScale);
      await one.engine.use(A._plugin);
      await two.engine.use(A._plugin);
      const Pool = defineActorPool(A, { size: 1 });
      await one.engine.use(Pool.plugin);
      await two.engine.use(Pool.plugin);
      const poolOne = one.engine.run(() => useActorPool(Pool));
      const poolTwo = two.engine.run(() => useActorPool(Pool));
      const idOne = poolOne.acquire(LIFE_1);
      const idTwo = poolTwo.acquire(LIFE_1);
      const readOne = childOf(one, idOne);
      const readTwo = childOf(two, idTwo);
      await one.advance(1, STEP);
      await two.advance(1, STEP);

      poolOne.release(idOne);
      await one.advance(1, STEP);
      const reused = poolOne.acquire(LIFE_2) === idOne;
      await one.advance(1, STEP);
      await two.advance(1, STEP);

      // The child of `two` at (40, 25) is its parent's (10, 10) plus its offset scaled by 3.
      expect({ reused, one: readOne(), two: readTwo() }).toEqual({
        reused: true,
        one: "710,55",
        two: "40,25",
      });
    }),
  ));
