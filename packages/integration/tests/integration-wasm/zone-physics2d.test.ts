/**
 * Zones with 2D bodies: real engine, real WASM, real plugin. A zone unload releases the bodies, 200 trips keep the
 * WASM pages flat, a modal and a sleeping keepAlive world freeze them, an unloaded body makes no contact.
 * No gravity in the contact tests (a ball falls at speed 10 onto a ground at y=30); gravity 600 elsewhere.
 */
import { afterEach, expect, it } from "vitest";
import {
  arrive,
  closeYards,
  depart,
  entityCount,
  frames,
  heights,
  leave,
  openYard,
  pages,
  type Opened,
  type Yard,
} from "./support/zone-physics2d-world";

afterEach(closeYards);

/**
 * Sampled after trips 40, 80, 120, 160 and 200, and after trip 0. Trip 0 is a warm-up trip outside the 200: the first
 * load grows the heap by 2 pages (19 to 21, measured), so the sample of trip 0 is taken once it is done.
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

it("zone unload releases the 6 bodies and a reload builds 6 new ones at the start", async () => {
  const world = await arrive0(6);
  const { yard } = world;
  const base = entityCount(yard);
  await arrive(world);
  const first = [...yard.ids];
  const loaded = {
    bodies: first.filter((id) => yard.physics.hasBody(id)).length,
    extra: entityCount(yard) - base,
  };
  const firstStart = heights(yard, first);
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
    sameStart: heights(yard, second),
    errors: yard.errors.length,
  }).toEqual({ bodies: 6, newIds: true, sameStart: firstStart, errors: 0 });
});

it("a zone with no body loads and unloads with no change and no error", async () => {
  const world = await openYard({ content: "empty", gravityY: 600 });
  const { yard } = world;
  const base = entityCount(yard);
  const [anchor] = yard.anchors;
  if (anchor === undefined) throw new Error("the scene anchor was not spawned");
  const anchorAt = yard.physics.getPosition(anchor);

  await arrive(world);
  const whileLoaded = entityCount(yard) - base;
  await leave(world);

  expect({
    whileLoaded,
    entities: entityCount(yard) - base,
    anchorBody: yard.physics.hasBody(anchor),
    anchorAt: yard.physics.getPosition(anchor),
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
  const world = await arrive0(6);
  const samples = await sample(world.yard, async () => {
    await arrive(world);
    await leave(world);
  });

  expect(flatAfterWarmup(samples)).toEqual({
    count: 6,
    measured: true,
    warmedUp: Array(5).fill(samples[1]),
    growth: true,
    flat: true,
  });
});

it("200 spawn and despawn rounds with no zone keep the WASM pages flat after the first 40", async () => {
  const world = await openYard({ content: "boxes", boxes: 0, gravityY: 600 });
  const { yard } = world;
  const samples = await sample(yard, async () => {
    const ids = Array.from({ length: 6 }, () => yard.boxes.spawn());
    await frames(yard, 4);
    for (const id of ids) yard.boxes.despawn(id);
    await frames(yard, 2);
  });

  expect(flatAfterWarmup(samples)).toEqual({
    count: 6,
    measured: true,
    warmedUp: Array(5).fill(samples[1]),
    growth: true,
    flat: true,
  });
});

it("a modal overlay freezes the zone bodies and the close moves them again", async () => {
  const world = await arrive0(3);
  const { yard } = world;
  await arrive(world);
  await frames(yard, 5);
  const ids = [...yard.ids];
  const before = heights(yard, ids);
  await yard.engine.inject("scenes").push("Pause");
  await frames(yard, 20);
  const under = heights(yard, ids);
  await yard.engine.inject("scenes").back();
  await frames(yard, 5);
  const after = heights(yard, ids);

  expect({
    movedUnder: under.map((y, index) => y - (before[index] ?? Number.NaN)),
    movedAfter: after.every((y, index) => y > (under[index] ?? Number.NaN)),
  }).toEqual({ movedUnder: [0, 0, 0], movedAfter: true });
});

it("a sleeping keepAlive world keeps its zone bodies at 0 movement, twice", async () => {
  const world = await arrive0(3, true);
  const { yard } = world;
  await arrive(world);
  await frames(yard, 5);
  const ids = [...yard.ids];
  const scenes = yard.engine.inject("scenes");
  const sleep = async () => {
    const before = heights(yard, ids);
    await scenes.push("Dungeon");
    await frames(yard, 20);
    const asleep = heights(yard, ids);
    return {
      bodies: ids.filter((id) => yard.physics.hasBody(id)).length,
      moved: asleep.map((y, index) => y - (before[index] ?? Number.NaN)),
    };
  };
  const wake = async () => {
    const before = heights(yard, ids);
    await scenes.back();
    await frames(yard, 5);
    return heights(yard, ids).every((y, index) => y > (before[index] ?? Number.NaN));
  };
  const first = await sleep();
  const wokeFirst = await wake();
  const second = await sleep();

  expect({
    first,
    wokeFirst,
    second,
    sameIds: yard.ids.every((id, index) => id === ids[index]),
    status: world.zones().status(world.zone),
  }).toEqual({
    first: { bodies: 3, moved: [0, 0, 0] },
    wokeFirst: true,
    second: { bodies: 3, moved: [0, 0, 0] },
    sameIds: true,
    status: "active",
  });
});

it("two zone bodies in contact deliver started on frame N when the zone stays", async () => {
  const control = await controlRun();

  expect({
    started: control.started,
    pair: control.pair,
    after: control.frame - control.arrivedAt,
  }).toEqual({
    started: 1,
    pair: true,
    after: 21,
  });
});

it("no contact of an unloaded zone body is delivered from the unload frame", async () => {
  const control = await controlRun();
  const world = await openYard({ content: "contact", gravityY: 0 });
  const { yard } = world;
  await arrive(world);
  await frames(yard, control.frame - 1 - yard.frame);
  const ids = [...yard.ids];
  depart(yard);
  await frames(yard, 6);
  const named = yard.heard.filter(
    (item) => item.frame >= control.frame && (ids.includes(item.a) || ids.includes(item.b)),
  );

  expect({
    unloadedAt: control.frame,
    status: world.zones().status(world.zone),
    named,
    errors: yard.errors.length,
  }).toEqual({
    unloadedAt: control.frame,
    status: "unloaded",
    named: [],
    errors: 0,
  });
});

/** A Yard of `boxes` boxes, the focus far from it. */
function arrive0(boxes: number, keepAlive = false): Promise<Opened> {
  return openYard({ content: "boxes", boxes, gravityY: 600, keepAlive });
}

/** A Yard of a ball and a ground that touch; the zone stays loaded for 60 frames. */
async function controlRun() {
  const world = await openYard({ content: "contact", gravityY: 0 });
  const { yard } = world;
  await arrive(world);
  const arrivedAt = yard.frame;
  await frames(yard, 60);
  const started = yard.heard.filter((item) => item.started);
  const [first] = started;
  return {
    arrivedAt,
    started: started.length,
    frame: first?.frame ?? Number.NaN,
    pair: first !== undefined && yard.ids.includes(first.a) && yard.ids.includes(first.b),
  };
}
