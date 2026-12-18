/**
 * Zones with 3D bodies: real engine, real WASM, real plugin. A zone unload releases the bodies, 200 trips keep the
 * WASM pages flat, a modal and a sleeping keepAlive world freeze them on x, y and z. The zone sits at z = 400 and
 * measures `hypot(x, z)` (the focus carries z in its `y`); the gravity is -20 on y.
 */
import { afterEach, expect, it } from "vitest";
import {
  arrive,
  closeYards,
  entityCount,
  frames,
  leave,
  moves,
  openYard,
  pages,
  positions,
  type Opened,
  type Yard,
} from "./support/zone-physics3d-world";

afterEach(closeYards);

/**
 * Sampled after trips 40, 80, 120, 160 and 200, and after trip 0. Trip 0 is a warm-up trip outside the 200: the first
 * load grows the heap, so the sample of trip 0 is taken once it is done.
 */
const SAMPLES = [40, 80, 120, 160, 200];

/** The pages after the warm-up trip 0, then after each of the trips in {@link SAMPLES} of the 200 trips: 6 samples. */
async function sample(yard: Yard, trip: () => Promise<void>): Promise<number[]> {
  await trip();
  const out = [pages(yard)];
  for (let index = 1; index <= 200; index += 1) {
    await trip();
    if (SAMPLES.includes(index)) out.push(pages(yard));
  }
  return out;
}

/** Pages at 40..200 equal, at most 1 page of growth from trip 0 to trip 40, and a real measure (above 0). */
function flatAfterWarmup(samples: readonly number[]) {
  const [first = Number.NaN, warm = Number.NaN] = samples;
  return {
    count: samples.length,
    measured: first > 0,
    warmedUp: samples.slice(1),
    growth: warm - first <= 1,
    flat: samples.slice(1).every((pagesNow) => pagesNow === warm),
  };
}

/** A line of the run for the PR body. */
function log(label: string, value: unknown): void {
  process.stdout.write(`[zone-physics3d] ${label} ${JSON.stringify(value)}\n`);
}

it("zone unload releases the 6 bodies and a reload builds 6 new ones at the start", async () => {
  const world = await boxesYard(6);
  const { yard } = world;
  const base = entityCount(yard);
  await arrive(world);
  const first = [...yard.ids];
  const loaded = {
    bodies: first.filter((id) => yard.physics.hasBody(id)).length,
    extra: entityCount(yard) - base,
  };
  const firstStart = positions(yard, first);
  await leave(world);
  const unloaded = {
    bodies: first.filter((id) => yard.physics.hasBody(id)).length,
    alive: first.filter((id) => yard.engine.isAlive(id)).length,
    extra: entityCount(yard) - base,
  };
  expect({ loaded, unloaded }).toEqual({
    loaded: { bodies: 6, extra: 6 },
    unloaded: { bodies: 0, alive: 0, extra: 0 },
  });
  await arrive(world);
  const second = [...yard.ids];

  expect({
    bodies: second.filter((id) => yard.physics.hasBody(id)).length,
    newIds: second.every((id) => !first.includes(id)),
    offZero: firstStart.every((at) => at.z === 400),
    sameStart: positions(yard, second),
    errors: yard.errors.length,
  }).toEqual({ bodies: 6, newIds: true, offZero: true, sameStart: firstStart, errors: 0 });
});

it("a zone with no body loads and unloads with no change and no error", async () => {
  const world = await openYard({ content: "empty", gravityY: -20 });
  const { yard } = world;
  const base = entityCount(yard);
  const [anchor] = yard.anchors;
  if (anchor === undefined) throw new Error("the scene anchor was not spawned");
  const anchorAt = yard.physics.getBodyState(anchor)?.position;

  await arrive(world);
  const whileLoaded = entityCount(yard) - base;
  await leave(world);

  expect({
    whileLoaded,
    entities: entityCount(yard) - base,
    anchorBody: yard.physics.hasBody(anchor),
    anchorAt: yard.physics.getBodyState(anchor)?.position,
    errors: yard.errors.length,
  }).toEqual({
    whileLoaded: 0,
    entities: 0,
    anchorBody: true,
    anchorAt,
    errors: 0,
  });
});

it("200 zone trips keep the WASM pages flat after the first 40", async () => {
  const world = await boxesYard(6);
  const samples = await sample(world.yard, async () => {
    await arrive(world);
    await leave(world);
  });
  log("zone trips: pages after trip 0, 40, 80, 120, 160, 200", samples);

  expect(flatAfterWarmup(samples)).toEqual({
    count: 6,
    measured: true,
    warmedUp: Array(5).fill(samples[1]),
    growth: true,
    flat: true,
  });
});

it("200 spawn and despawn rounds with no zone keep the WASM pages flat after the first 40", async () => {
  const world = await openYard({ content: "boxes", boxes: 0, gravityY: -20 });
  const { yard } = world;
  const samples = await sample(yard, async () => {
    const ids = Array.from({ length: 6 }, () => yard.boxes.spawn());
    await frames(yard, 4);
    for (const id of ids) yard.boxes.despawn(id);
    await frames(yard, 2);
  });
  log("control rounds: pages after round 0, 40, 80, 120, 160, 200", samples);

  expect(flatAfterWarmup(samples)).toEqual({
    count: 6,
    measured: true,
    warmedUp: Array(5).fill(samples[1]),
    growth: true,
    flat: true,
  });
});

it("a modal overlay freezes the zone bodies on x, y and z and the close moves them again", async () => {
  const world = await boxesYard(6);
  const { yard } = world;
  await arrive(world);
  await frames(yard, 5);
  const ids = [...yard.ids];
  const before = positions(yard, ids);
  await yard.engine.inject("scenes").push("Pause");
  await frames(yard, 20);
  const under = positions(yard, ids);
  await yard.engine.inject("scenes").back();
  await frames(yard, 5);
  const after = positions(yard, ids);
  const movedUnder = moves(before, under);
  const movedAfter = moves(under, after);
  log("modal: moved under", movedUnder);
  log("modal: moved after the close", movedAfter);

  expect({
    movedUnder,
    movedAfter: movedAfter.every((move) => move.y < 0),
  }).toEqual({
    movedUnder: Array(6).fill({ x: 0, y: 0, z: 0 }),
    movedAfter: true,
  });
});

it("a sleeping keepAlive world keeps its zone bodies at 0 movement on x, y and z, twice", async () => {
  const world = await boxesYard(6, true);
  const { yard } = world;
  await arrive(world);
  await frames(yard, 5);
  const ids = [...yard.ids];
  const scenes = yard.engine.inject("scenes");
  const sleep = async () => {
    const before = positions(yard, ids);
    await scenes.push("Dungeon");
    await frames(yard, 20);
    const asleep = positions(yard, ids);
    return {
      bodies: ids.filter((id) => yard.physics.hasBody(id)).length,
      moved: moves(before, asleep),
    };
  };
  const wake = async () => {
    const before = positions(yard, ids);
    await scenes.back();
    await frames(yard, 5);
    return moves(before, positions(yard, ids));
  };
  const first = await sleep();
  const woke = await wake();
  const second = await sleep();
  log("keepAlive: moved while asleep, first", first.moved);
  log("keepAlive: moved after the wake", woke);
  log("keepAlive: moved while asleep, second", second.moved);

  expect({
    first,
    wokeFell: woke.every((move) => move.y < 0),
    second,
    sameIds: yard.ids.every((id, index) => id === ids[index]),
    status: world.zones().status(world.zone),
  }).toEqual({
    first: { bodies: 6, moved: Array(6).fill({ x: 0, y: 0, z: 0 }) },
    wokeFell: true,
    second: { bodies: 6, moved: Array(6).fill({ x: 0, y: 0, z: 0 }) },
    sameIds: true,
    status: "active",
  });
});

/** A Yard of `boxes` boxes at z = 400 under a gravity of -20, the focus far from it. */
function boxesYard(boxes: number, keepAlive = false): Promise<Opened> {
  return openYard({ content: "boxes", boxes, gravityY: -20, keepAlive });
}
