// packages/camera-core/tests/camera-target-reader.test.ts
/**
 * @file The public target reader: `getCameraTargetReader(engine)`, its four statuses, the lifetime
 * of the refs it holds, and the cost of a stale generation.
 *
 * Real engine, real transforms, real `advance`. The reader is reached through `readerOf`, which
 * asserts the export is a function, so an absent export fails an assertion. Not typechecked:
 * `packages/camera-core/tsconfig.json` includes `src` only.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { unpackEntityId, type EntityId, type GwenEngine } from "@gwenjs/core";
import type { TransformSample2D } from "@gwenjs/schema";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { CameraSystem } from "../src/camera-system.js";
import { addFollower, makeTargets } from "./helpers/follow-target.js";
import { readerObject, readerOf, sample2D, sample3D, statuses } from "./helpers/follow-lost.js";

const openEngines: GwenEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (openEngines.length > 0) await openEngines.pop()?.stop();
});

/** A real engine, stopped in `afterEach`. No camera system unless a test installs it. */
async function makeEngine(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 100 });
  openEngines.push(engine);
  return engine;
}

/** A real engine with the camera system and two viewports, stopped in `afterEach`. */
async function makeCameraEngine(): Promise<GwenEngine> {
  const engine = await makeEngine();
  await engine.use(RenderHostPlugin());
  engine.inject("viewportManager").set("main", { x: 0, y: 0, width: 1, height: 1 });
  engine.inject("viewportManager").set("minimap", { x: 0, y: 0, width: 1, height: 1 });
  await engine.use(CameraSystem());
  return engine;
}

/** Reads the 2D pose of `target` once per frame until it is `Ok`, at most `frames` frames. */
async function readUntilOk(
  engine: GwenEngine,
  target: EntityId,
  out: TransformSample2D,
  frames = 3,
): Promise<number[]> {
  const reader = readerOf(engine);
  const { index, generation } = unpackEntityId(target);
  const seen = [reader.read2D(index, generation, out)];
  for (let frame = 0; frame < frames && seen[seen.length - 1] !== statuses().Ok; frame += 1) {
    await engine.advance(0.016);
    seen.push(reader.read2D(index, generation, out));
  }
  return seen;
}

describe("getCameraTargetReader", () => {
  it("getCameraTargetReader reads a 2D pose into the sample it is given, Pending before the history exists, then Ok", async () => {
    const engine = await makeEngine();
    const target = (await makeTargets(engine)).spawn(100, 200, 0, false);
    const { index, generation } = unpackEntityId(target);
    const reader = readerOf(engine);
    const out = sample2D();

    const first = reader.read2D(index, generation, out);
    const afterFirst = { ...out };
    const seen = await readUntilOk(engine, target, out);

    const status = statuses();
    expect(status).toEqual({ Ok: 0, Pending: 1, NoTransform: 2, Gone: 3 });
    expect(first).toBe(status.Pending);
    expect(afterFirst).toEqual(sample2D()); // untouched until Ok
    expect(seen[seen.length - 1]).toBe(status.Ok);
    expect(out).toMatchObject({ x: 100, y: 200, scaleX: 1, scaleY: 1 });
  });

  it("getCameraTargetReader reports NoTransform for a live entity without the wanted transform and leaves the sample untouched", async () => {
    const engine = await makeEngine();
    const bare = engine.createEntity();
    const only3D = (await makeTargets(engine, "3d")).spawn(1, 2, 3, false);
    const reader = readerOf(engine);
    const out = sample2D();

    const bareIds = unpackEntityId(bare);
    const only3DIds = unpackEntityId(only3D);
    const statusOfBare = reader.read2D(bareIds.index, bareIds.generation, out);
    const statusOf3D = reader.read2D(only3DIds.index, only3DIds.generation, out);
    await engine.advance(0.016);
    const again = reader.read2D(only3DIds.index, only3DIds.generation, out);

    const status = statuses();
    expect([statusOfBare, statusOf3D, again]).toEqual([
      status.NoTransform,
      status.NoTransform,
      status.NoTransform,
    ]);
    expect(out).toEqual(sample2D());
  });

  it("getCameraTargetReader reports Gone for a destroyed target and for the old generation of a recycled slot", async () => {
    const engine = await makeEngine();
    const targets = await makeTargets(engine);
    const old = targets.spawn(100, 0, 0, false);
    targets.despawn(old);
    const reused = targets.spawn(300, 0, 0, false);
    const oldIds = unpackEntityId(old);
    const reusedIds = unpackEntityId(reused);
    expect(reusedIds.index).toBe(oldIds.index);
    expect(reusedIds.generation).toBe(oldIds.generation + 1);
    const reader = readerOf(engine);
    const out = sample2D();

    const staleStatus = reader.read2D(oldIds.index, oldIds.generation, out);
    const liveStatus = reader.read2D(reusedIds.index, reusedIds.generation, out);
    targets.despawn(reused);
    await engine.advance(0.016);
    const destroyedStatus = reader.read2D(reusedIds.index, reusedIds.generation, out);

    const status = statuses();
    expect(staleStatus).toBe(status.Gone);
    expect(liveStatus).toBe(status.Pending); // generation + 1 is the live one
    expect(destroyedStatus).toBe(status.Gone);
    expect(out).toEqual(sample2D());
  });

  it("getCameraTargetReader reads a 3D pose through read3D", async () => {
    const engine = await makeEngine();
    const target = (await makeTargets(engine, "3d")).spawn(1, 2, 3, false);
    const { index, generation } = unpackEntityId(target);
    const reader = readerOf(engine);
    const out = sample3D();

    const first = reader.read3D(index, generation, out);
    await engine.advance(0.016);
    const second = reader.read3D(index, generation, out);
    await engine.advance(0.016);
    const third = reader.read3D(index, generation, out);

    const status = statuses();
    expect(first).toBe(status.Pending);
    expect([second, third]).toContain(status.Ok);
    expect(third).toBe(status.Ok);
    expect(out).toMatchObject({ x: 1, y: 2, z: 3, qw: 1, scaleX: 1, scaleY: 1, scaleZ: 1 });
  });
});

describe("getCameraTargetReader — one ref per target, and its lifetime", () => {
  it("two consumers that read in different phases of the frame keep Ok on every frame", async () => {
    const engine = await makeEngine();
    const target = (await makeTargets(engine)).spawn(40, 0, 0, false);
    const { index, generation } = unpackEntityId(target);
    const reader = readerOf(engine);
    const track = vi.spyOn(engine.inject("transform:2d"), "track");
    const inUpdate: number[] = [];
    const inAfterUpdate: number[] = [];
    const early = sample2D();
    const late = sample2D();
    engine.hooks.hook("engine:update", () => {
      inUpdate.push(reader.read2D(index, generation, early));
    });
    engine.hooks.hook("engine:after-update", () => {
      inAfterUpdate.push(reader.read2D(index, generation, late));
    });

    for (let frame = 0; frame < 5; frame += 1) await engine.advance(0.016);

    const status = statuses();
    expect(inUpdate.slice(1)).toEqual([status.Ok, status.Ok, status.Ok, status.Ok]);
    expect(inAfterUpdate.slice(1)).toEqual([status.Ok, status.Ok, status.Ok, status.Ok]);
    expect(early.x).toBe(40);
    expect(late.x).toBe(40);
    expect(track).toHaveBeenCalledTimes(1);
  });

  it("a ref that nobody reads for two update ticks is released, with no CameraSystem installed", async () => {
    const engine = await makeEngine();
    const target = (await makeTargets(engine)).spawn(7, 0, 0, false);
    const { index, generation } = unpackEntityId(target);
    const release = vi.spyOn(engine.inject("transform:2d"), "release");
    readerOf(engine).read2D(index, generation, sample2D());

    await engine.advance(0.016);
    expect(release).toHaveBeenCalledTimes(0); // one tick without a read is inside the grace

    await engine.advance(0.016);
    expect(release).toHaveBeenCalledTimes(1);

    await engine.advance(0.016);
    expect(release).toHaveBeenCalledTimes(1); // nothing is held any more
  });

  it("the target reader gives back its refs when the engine stops", async () => {
    const engine = await makeEngine();
    const target = (await makeTargets(engine)).spawn(7, 0, 0, false);
    const { index, generation } = unpackEntityId(target);
    const release = vi.spyOn(engine.inject("transform:2d"), "release");
    readerOf(engine).read2D(index, generation, sample2D());
    expect(release).toHaveBeenCalledTimes(0);
    openEngines.splice(openEngines.indexOf(engine), 1); // stopped here, not in afterEach

    await engine.stop();

    expect(release).toHaveBeenCalledTimes(1);
  });

  it("two engines read their own target for the same entity ids through the reader", async () => {
    const first = await makeEngine();
    const second = await makeEngine();
    const firstTarget = (await makeTargets(first)).spawn(100, 0, 0, false);
    const secondTarget = (await makeTargets(second)).spawn(900, 0, 0, false);
    expect(secondTarget).toBe(firstTarget);
    const { index, generation } = unpackEntityId(firstTarget);
    expect(readerObject(first)).not.toBe(readerObject(second));
    const firstOut = sample2D();
    const secondOut = sample2D();

    await readUntilOk(first, firstTarget, firstOut);
    await readUntilOk(second, secondTarget, secondOut);
    const firstStatus = readerOf(first).read2D(index, generation, firstOut);
    const secondStatus = readerOf(second).read2D(index, generation, secondOut);

    expect([firstStatus, secondStatus]).toEqual([statuses().Ok, statuses().Ok]);
    expect([firstOut.x, secondOut.x]).toEqual([100, 900]);
  });
});

describe("getCameraTargetReader — a stale generation", () => {
  it("a follow of a recycled slot asks isAlive once and not once per frame", async () => {
    const engine = await makeCameraEngine();
    const targets = await makeTargets(engine);
    const old = targets.spawn(100);
    targets.despawn(old);
    const reused = targets.spawn(300);
    expect(unpackEntityId(reused).index).toBe(unpackEntityId(old).index);
    addFollower(engine, "main", { target: reused });
    addFollower(engine, "minimap", { target: old, x: 5 });
    const isAlive = vi.spyOn(engine, "isAlive");

    for (let frame = 0; frame < 4; frame += 1) await engine.advance(0.016);

    const askedForOld = isAlive.mock.calls.filter(([id]) => id === old).length;
    expect(engine.inject("cameraManager").get("main")?.worldTransform.position.x).toBeCloseTo(300);
    expect(engine.inject("cameraManager").get("minimap")?.worldTransform.position.x).toBeCloseTo(5);
    expect(askedForOld).toBe(1);
  });

  it("two stale followers of one slot ask isAlive once each and not once per frame", async () => {
    const engine = await makeCameraEngine();
    const targets = await makeTargets(engine);
    const first = targets.spawn(100);
    targets.despawn(first);
    const second = targets.spawn(300);
    targets.despawn(second);
    expect(unpackEntityId(second).index).toBe(unpackEntityId(first).index);
    expect(unpackEntityId(second).generation).toBe(unpackEntityId(first).generation + 1);
    addFollower(engine, "main", { target: first, x: 5 });
    addFollower(engine, "minimap", { target: second, x: 6 });
    const isAlive = vi.spyOn(engine, "isAlive");

    for (let frame = 0; frame < 4; frame += 1) await engine.advance(0.016);

    const asked = (id: EntityId): number => isAlive.mock.calls.filter(([c]) => c === id).length;
    expect(engine.inject("cameraManager").get("main")?.worldTransform.position.x).toBeCloseTo(5);
    expect(engine.inject("cameraManager").get("minimap")?.worldTransform.position.x).toBeCloseTo(6);
    expect([asked(first), asked(second)]).toEqual([1, 1]);
  });
});
