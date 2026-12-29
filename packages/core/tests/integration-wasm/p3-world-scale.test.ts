/** @file `useTransform()` reads the 2D world scale. Real WASM, public API. */
import { expect, it } from "vitest";
import type { SpawnPlace } from "@gwenjs/schema";

import { entityIndex, type EntityId } from "../../src/types/entity.js";
import * as A from "../../src/actor/index";
import { createRealEngine, type RealEngineHandle as Handle } from "./harness.js";
import { flipPictures } from "./support/flip-pictures.js";

const STEP = 1 / 60;
const Plain = A.definePrefab([]);

type Transform = ReturnType<typeof A.useTransform>;

/** The scale of `world`, then the scale of `worldRaw`: x, y, x, y. */
const read = ({ world, worldRaw }: Transform): number[] => [
  world.scaleX,
  world.scaleY,
  worldRaw.scaleX,
  worldRaw.scaleY,
];

async function withEngine(body: (handle: Handle) => Promise<void>, physicsHz = 60): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64, physicsHz });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** Installs an actor on `handle`. It keeps each handle and what its factory read. */
async function units(handle: Handle) {
  const made: Transform[] = [];
  const inFactory: number[][] = [];
  const Unit = A.defineActor("p3-world-scale-unit", Plain, () => {
    const t = A.useTransform();
    made.push(t);
    inFactory.push(read(t));
  });
  await handle.engine.use(Unit._plugin);
  const spawn = (place: SpawnPlace): { id: EntityId; t: Transform } => {
    const id = handle.engine.run(() => A.useActor(Unit).spawn(place));
    const t = made.at(-1);
    if (t === undefined) throw new Error("the factory did not run");
    return { id, t };
  };
  return { Unit, made, inFactory, spawn };
}

/** The scale the `transform:2d` reader of `handle` gives for `id`, from the next frame on. */
function readerOf(handle: Handle, id: EntityId): () => number[] {
  const reader = handle.engine.inject("transform:2d");
  const ref = reader.track(id);
  const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  return () => (reader.read(ref, out) ? [out.scaleX, out.scaleY] : []);
}

type Pose = Transform["world"];

/** |rotation|, scale x and scale y. A half turn reads pi or -pi: the sign is not the point. */
const turnAndScale = ({ rotation, scaleX, scaleY }: Omit<Pose, "x" | "y" | "z">): number[] =>
  [Math.abs(rotation), scaleX, scaleY].map((n) => Number(n.toFixed(4)));

/** The pose the `transform:2d` reader of `handle` gives for `id`, from the next frame on. */
function readerPoseOf(handle: Handle, id: EntityId): () => number[] {
  const reader = handle.engine.inject("transform:2d");
  const ref = reader.track(id);
  const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  return () => (reader.read(ref, out) ? turnAndScale(out) : []);
}

/** The pose of `id` in the bulk copy of all 2D transforms: 8 floats a slot. */
function bulkPoseOf(handle: Handle, id: EntityId): number[] {
  const slots = 64;
  const bytes = slots * 32;
  const ptr = handle.bridge.allocSharedBuffer(bytes);
  try {
    handle.bridge.syncTransformsToBuffer(ptr, slots);
    const view = handle.engine.memory.view({
      name: "p3-world-scale-bulk",
      type: "f32",
      ptr: () => ptr,
      length: () => slots * 8,
    });
    try {
      const at = entityIndex(id) * 8;
      const [rotation = NaN, scaleX = NaN, scaleY = NaN] = view.array.slice(at + 2, at + 5);
      return turnAndScale({ rotation, scaleX, scaleY });
    } finally {
      view.dispose();
    }
  } finally {
    handle.bridge.freeSharedBuffer(ptr, bytes);
  }
}

it("scale 3 then scaleTo 2 4", () =>
  withEngine(async (handle) => {
    const { spawn } = await units(handle);
    const { t } = spawn({ scale: 3 });
    await handle.advance(1, STEP);
    const spawned = read(t);
    t.scaleTo(2, 4);
    await handle.advance(1, STEP);
    expect([spawned, read(t)]).toEqual([
      [3, 3, 3, 3],
      [2, 4, 2, 4],
    ]);
  }));

it("child 3 under parent 2 reads 6", () =>
  withEngine(async (handle) => {
    await handle.advance(1, STEP);
    const { inFactory, spawn } = await units(handle);
    const parent = { entityId: spawn({ scale: 2 }).id };
    const child = spawn({ scale: 3, parent });
    const mirrored = spawn({ scale: -3, parent });
    const readers = [readerOf(handle, child.id), readerOf(handle, mirrored.id)];
    await handle.advance(1, STEP);
    expect([inFactory, [read(child.t), read(mirrored.t)], readers.map((scale) => scale())]).toEqual(
      [
        [
          [2, 2, 2, 2],
          [6, 6, 6, 6],
          [6, 6, 6, 6],
        ],
        [
          [6, 6, 6, 6],
          [6, 6, 6, 6],
        ],
        [
          [6, 6],
          [6, 6],
        ],
      ],
    );
  }));

it("in render world reads the interpolated scale", () =>
  withEngine(async (handle) => {
    const { spawn } = await units(handle);
    const { id, t } = spawn({ scale: 2 });
    const reader = readerOf(handle, id);
    const seen: { alpha: number; world: number[]; reader: number[]; raw: number[] }[] = [];
    handle.engine.hooks.hook("engine:render", (alpha: number) => {
      seen.push({
        alpha: Number(alpha.toFixed(3)),
        world: [t.world.scaleX, t.world.scaleY],
        reader: reader(),
        raw: [t.worldRaw.scaleX, t.worldRaw.scaleY],
      });
    });
    // At 30 Hz, a frame of 1/60 s steps every other time: the fifth one renders between two steps.
    await handle.advance(2, STEP);
    t.scaleTo(4, 6);
    await handle.advance(3, STEP);
    expect(seen.at(-1)).toEqual({ alpha: 0.5, world: [3, 4], reader: [3, 4], raw: [4, 6] });

    // A flip is a cut, in 2D and in 3D, on every picture: see `support/flip-pictures.ts`.
    const { seen: filmed, want } = await flipPictures();
    expect(filmed).toEqual(want);

    // A parent that flips between two steps: the render between them shows the new pose.
    const parent = spawn({});
    const child = spawn({ at: [10, 0], parent: { entityId: parent.id } });
    const flip: { alpha: number; pose: number[] }[] = [];
    handle.engine.hooks.hook("engine:render", (alpha: number) => {
      flip.push({ alpha: Number(alpha.toFixed(3)), pose: turnAndScale(child.t.world) });
    });
    await handle.advance(1, STEP);
    parent.t.scaleTo(-1, 1);
    await handle.advance(3, STEP);
    expect(flip.at(-1)).toEqual({ alpha: 0.5, pose: [3.1416, 1, -1] });
  }, 30));

it("x y negative zero and default scales", () =>
  withEngine(async (handle) => {
    const { spawn } = await units(handle);
    const made = [spawn({ scale: [2, 4] }), spawn({ scale: [-1, 0] }), spawn({})];
    await handle.advance(1, STEP);
    expect(made.map(({ t }) => read(t))).toEqual([
      [2, 4, 2, 4],
      [-1, 0, -1, 0],
      [1, 1, 1, 1],
    ]);

    // Under a mirrored parent the four reads give the half turn and a negative scale y.
    const parent = { entityId: spawn({ scale: [-1, 1] }).id };
    const child = spawn({ at: [10, 0], parent });
    const reader = readerPoseOf(handle, child.id);
    await handle.advance(1, STEP);
    const want = [3.1416, 1, -1];
    expect([
      turnAndScale(child.t.world),
      turnAndScale(child.t.worldRaw),
      reader(),
      bulkPoseOf(handle, child.id),
    ]).toEqual([want, want, want, want]);
  }));

it("physicsHz 0 reads the spawn scale", () =>
  withEngine(async (handle) => {
    const { inFactory, spawn } = await units(handle);
    const { t } = spawn({ scale: [3, 5] });
    const inRender: number[][] = [];
    handle.engine.hooks.hook("engine:render", () => {
      inRender.push(read(t));
    });
    await handle.advance(1, STEP);
    const want = [3, 5, 3, 5];
    expect([inFactory, inRender, read(t)]).toEqual([[want], [want], want]);
  }, 0));

it("two engines read their own scale", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      const one = (await units(first)).spawn({ scale: 2 });
      const two = (await units(second)).spawn({ scale: 5 });
      await first.advance(1, STEP);
      await second.advance(1, STEP);
      // The same slot in both engines: the read cannot come from a shared place.
      expect([one.id === two.id, read(one.t), read(two.t)]).toEqual([
        true,
        [2, 2, 2, 2],
        [5, 5, 5, 5],
      ]);
    }),
  ));

it("pool reuse reads the new scale", () =>
  withEngine(async (handle) => {
    const { Unit, made } = await units(handle);
    const Pool = A.defineActorPool(Unit, { size: 1 });
    await handle.engine.use(Pool.plugin);
    const pool = handle.engine.run(() => A.useActorPool(Pool));
    const id = pool.acquire({ scale: 2 });
    await handle.advance(1, STEP);
    const first = made.map(read);
    pool.release(id);
    await handle.advance(1, STEP);
    const again = pool.acquire({ scale: [5, 7] });
    await handle.advance(1, STEP);
    expect([again === id, first, made.map(read)]).toEqual([true, [[2, 2, 2, 2]], [[5, 7, 5, 7]]]);
  }));

it("destroyed entity reads 1", () =>
  withEngine(async (handle) => {
    const { spawn } = await units(handle);
    const { id, t } = spawn({ scale: 3 });
    await handle.advance(1, STEP);
    const alive = read(t);
    handle.engine.destroyEntity(id);
    expect([alive, read(t)]).toEqual([
      [3, 3, 3, 3],
      [1, 1, 1, 1],
    ]);
  }));
