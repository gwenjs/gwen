/**
 * Shared dispatch of decoded contacts and sensor transitions.
 * `tests/*.test.ts` are outside `tsconfig.test.json` (`include` is `tests/types` only).
 */

import { afterEach, expect, it } from "vitest";
import type { GwenEngine } from "#gwen/core";
import { createEngine } from "@gwenjs/core/node";
import type { GwenErrorPayload } from "@gwenjs/schema";
import * as api from "../src/index.js";
import type { CollisionContact, CollisionEventLayout, SensorState } from "../src/index.js";

const SERVICE_KEY = "physics-test";

const engines: GwenEngine[] = [];

afterEach(async () => {
  const pending = engines.splice(0);
  for (const engine of pending) await engine.stop();
});

async function openEngine(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 8 });
  engines.push(engine);
  return engine;
}

function write16(
  view: DataView,
  index: number,
  slotA: number,
  slotB: number,
  flags: number,
  colA: number,
  colB: number,
): void {
  const base = index * 16;
  view.setUint32(base, slotA, true);
  view.setUint32(base + 4, slotB, true);
  view.setUint32(base + 8, flags, true);
  view.setUint16(base + 12, colA, true);
  view.setUint16(base + 14, colB, true);
}

function write20(
  view: DataView,
  index: number,
  slotA: number,
  slotB: number,
  colA: number,
  colB: number,
  flags: number,
): void {
  const base = index * 20;
  view.setUint32(base, slotA, true);
  view.setUint32(base + 4, slotB, true);
  view.setUint32(base + 8, colA, true);
  view.setUint32(base + 12, colB, true);
  view.setUint8(base + 16, flags);
}

interface PackedFrame {
  readonly view: DataView;
  readonly count: number;
}

interface SensorRead {
  read(entityId: bigint, sensorId: number): SensorState;
  update?(entityId: bigint, sensorId: number, started: boolean): void;
  set?(entityId: bigint, sensorId: number, state: SensorState): void;
}

interface Harness {
  frames: Array<PackedFrame | undefined>;
  owners: Map<number, bigint>;
  sensors: Map<number, number>;
  order: string[];
  contactBatches: CollisionContact[][];
  adapter: {
    readonly dim: "2d";
    readonly api: { readonly marker: string };
    readonly eventLayout: CollisionEventLayout;
    step(dt: number): void;
    eventView(): PackedFrame | undefined;
    resolveEntity(slot: number): bigint | undefined;
    resolveSensorId(slot: number, reportedId: number | undefined): number | undefined;
    onEntityDestroy(entityId: bigint): void;
    dispose(): void;
    onContacts?(contacts: readonly CollisionContact[]): void;
  };
}

function harness(eventLayout: CollisionEventLayout): Harness {
  const frames: Array<PackedFrame | undefined> = [];
  const owners = new Map<number, bigint>();
  const sensors = new Map<number, number>();
  const order: string[] = [];
  const contactBatches: CollisionContact[][] = [];
  const adapter = {
    dim: "2d" as const,
    api: { marker: "events" },
    eventLayout,
    step(_dt: number) {},
    eventView(): PackedFrame | undefined {
      return frames.shift();
    },
    resolveEntity(slot: number): bigint | undefined {
      return owners.get(slot);
    },
    resolveSensorId(slot: number, reportedId: number | undefined): number | undefined {
      if (reportedId === undefined) return undefined;
      const accepted = sensors.get(slot);
      if (accepted !== reportedId) return undefined;
      return accepted;
    },
    onEntityDestroy(_entityId: bigint) {},
    dispose() {},
    onContacts(contacts: readonly CollisionContact[]) {
      order.push("onContacts");
      contactBatches.push([...contacts]);
    },
  };
  return { frames, owners, sensors, order, contactBatches, adapter };
}

const LAYOUT_16: CollisionEventLayout = { stride: 16, idWidth: 2 };
const LAYOUT_20: CollisionEventLayout = { stride: 20, idWidth: 4 };

function frame16(
  rows: ReadonlyArray<readonly [number, number, number, number, boolean]>,
): PackedFrame {
  const view = new DataView(new ArrayBuffer(rows.length * 16));
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row === undefined) continue;
    write16(view, index, row[0], row[1], row[4] ? 1 : 0, row[2], row[3]);
  }
  return { view, count: rows.length };
}

function frame20(
  rows: ReadonlyArray<readonly [number, number, number, number, boolean]>,
): PackedFrame {
  const view = new DataView(new ArrayBuffer(rows.length * 20));
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row === undefined) continue;
    write20(view, index, row[0], row[1], row[2], row[3], row[4] ? 1 : 0);
  }
  return { view, count: rows.length };
}

async function usePlugin(
  engine: GwenEngine,
  name: string,
  box: Harness,
  capture?: (sensors: SensorRead | undefined) => void,
): Promise<void> {
  const plugin = api.createPhysicsPlugin(
    name,
    SERVICE_KEY,
    (_engine, _config, ctx) => {
      capture?.(ctx?.sensors);
      return box.adapter;
    },
    { defaults: {} },
  )();
  await engine.use(plugin);
}

async function listenContacts(
  engine: GwenEngine,
  into: CollisionContact[],
  order?: string[],
): Promise<void> {
  await engine.run(() => {
    api.onContact((contact) => {
      order?.push("onContact");
      into.push(contact);
    });
  });
}

const started = new WeakSet<GwenEngine>();

/** One real frame: before-update steps the adapter, then update dispatches its events. */
async function update(engine: GwenEngine): Promise<void> {
  if (!started.has(engine)) {
    await engine.startExternal();
    started.add(engine);
  }
  await engine.advance(0.016);
}

it("dispatches contacts on engine:update through the per-engine registry", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "dispatch-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  const received: CollisionContact[] = [];
  await listenContacts(engine, received);
  box.frames.push(frame16([[1, 2, 7, 8, true]]));
  await update(engine);
  expect(received.length).toBe(1);
  expect(received[0]).toEqual({
    entityA,
    entityB,
    aColliderId: 7,
    bColliderId: 8,
    started: true,
  });
});

it("a frame queued during a freeze is not dispatched and is delivered once after resume", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "freeze-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  const received: CollisionContact[] = [];
  await listenContacts(engine, received);
  await engine.startExternal();
  engine.timeScale = 0;
  box.frames.push(frame16([[1, 2, 7, 8, true]]));
  await engine.advance(0.016);
  expect(received.length).toBe(0);
  expect(box.frames.length).toBe(1);
  engine.timeScale = 1;
  await engine.advance(0.016);
  expect(received.length).toBe(1);
  expect(received[0]).toEqual({
    entityA,
    entityB,
    aColliderId: 7,
    bColliderId: 8,
    started: true,
  });
  expect(box.frames.length).toBe(0);
  engine.timeScale = 0;
  box.frames.push(frame16([[1, 2, 9, 10, true]]));
  await engine.advance(0.016);
  expect(received.length).toBe(1);
  expect(box.frames.length).toBe(1);
});

it("one plugin object on two engines: the frozen engine dispatches nothing, the running one does", async () => {
  const engineA = await openEngine();
  const engineB = await openEngine();
  const boxes: Harness[] = [];
  const plugin = api.createPhysicsPlugin(
    "one-object",
    SERVICE_KEY,
    () => {
      const box = harness(LAYOUT_16);
      boxes.push(box);
      return box.adapter;
    },
    { defaults: {} },
  )();
  await engineA.use(plugin);
  await engineB.use(plugin);
  const boxA = boxes[0];
  const boxB = boxes[1];
  const entityA1 = engineA.createEntity();
  const entityA2 = engineA.createEntity();
  const entityB1 = engineB.createEntity();
  const entityB2 = engineB.createEntity();
  boxA?.owners.set(1, entityA1);
  boxA?.owners.set(2, entityA2);
  boxB?.owners.set(1, entityB1);
  boxB?.owners.set(2, entityB2);
  const receivedA: CollisionContact[] = [];
  const receivedB: CollisionContact[] = [];
  await listenContacts(engineA, receivedA);
  await listenContacts(engineB, receivedB);
  await engineA.startExternal();
  await engineB.startExternal();
  engineA.timeScale = 0;
  boxA?.frames.push(frame16([[1, 2, 5, 6, true]]));
  boxB?.frames.push(frame16([[1, 2, 7, 8, true]]));
  // Registered after the plugin's own hook: B has stepped when the frozen engine runs a whole frame.
  engineB.hooks.hook("engine:before-update", async () => {
    await engineA.advance(0.016);
  });
  await engineB.advance(0.016);
  expect(receivedA.length).toBe(0);
  expect(boxA?.frames.length).toBe(1);
  expect(receivedB.length).toBe(1);
  expect(receivedB[0]).toEqual({
    entityA: entityB1,
    entityB: entityB2,
    aColliderId: 7,
    bColliderId: 8,
    started: true,
  });
});

it("two engines dispatch to their own callbacks", async () => {
  const engineA = await openEngine();
  const engineB = await openEngine();
  const boxes: Harness[] = [];
  const factory = api.createPhysicsPlugin(
    "two-engines",
    SERVICE_KEY,
    () => {
      const box = harness(LAYOUT_16);
      boxes.push(box);
      return box.adapter;
    },
    { defaults: {} },
  );
  await engineA.use(factory());
  await engineB.use(factory());
  const boxA = boxes[0];
  const boxB = boxes[1];
  const entityA1 = engineA.createEntity();
  const entityA2 = engineA.createEntity();
  const entityB1 = engineB.createEntity();
  const entityB2 = engineB.createEntity();
  boxA?.owners.set(1, entityA1);
  boxA?.owners.set(2, entityA2);
  boxB?.owners.set(1, entityB1);
  boxB?.owners.set(2, entityB2);
  const receivedA: CollisionContact[] = [];
  const receivedB: CollisionContact[] = [];
  await listenContacts(engineA, receivedA);
  await listenContacts(engineB, receivedB);
  boxA?.frames.push(frame16([[1, 2, 5, 6, true]]));
  boxB?.frames.push({ view: new DataView(new ArrayBuffer(0)), count: 0 });
  await update(engineA);
  await update(engineB);
  expect(receivedA.length).toBe(1);
  expect(receivedA[0]).toEqual({
    entityA: entityA1,
    entityB: entityA2,
    aColliderId: 5,
    bColliderId: 6,
    started: true,
  });
  expect(receivedB.length).toBe(0);
});

it("physics:collision receives the resolved contacts", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "collision-hook-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  box.sensors.set(1, 4);
  const order: string[] = [];
  const batches: CollisionContact[][] = [];
  engine.hooks.hook("physics:sensor:changed", () => {
    order.push("sensor");
  });
  engine.hooks.hook("physics:collision", (contacts) => {
    order.push("collision");
    batches.push([...contacts]);
  });
  const received: CollisionContact[] = [];
  await listenContacts(engine, received, order);
  box.frames.push(frame16([[1, 2, 4, 9, true]]));
  await update(engine);
  expect(batches.length).toBe(1);
  expect(batches[0]).toEqual([
    {
      entityA,
      entityB,
      aColliderId: 4,
      bColliderId: 9,
      started: true,
    },
  ]);
  expect(order).toEqual(["sensor", "collision", "onContact"]);
});

it("reads the 20-byte layout when the adapter declares it", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_20);
  await usePlugin(engine, "layout-20-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  const received: CollisionContact[] = [];
  await listenContacts(engine, received);
  box.frames.push(frame20([[1, 2, 0xffffffff, 9, true]]));
  await update(engine);
  expect(received.length).toBe(1);
  const contact = received[0];
  expect(contact?.entityA).toBe(entityA);
  expect(contact?.entityB).toBe(entityB);
  expect(contact?.started).toBe(true);
  expect(contact === undefined ? true : Object.hasOwn(contact, "aColliderId")).toBe(false);
  expect(contact?.bColliderId).toBe(9);
});

it("a slot with no owner is skipped", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "ownerless-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  const entityC = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  box.owners.set(3, entityC);
  const received: CollisionContact[] = [];
  await listenContacts(engine, received);
  box.frames.push(
    frame16([
      [1, 2, 1, 2, true],
      [3, 4, 3, 4, true],
    ]),
  );
  await update(engine);
  expect(received.length).toBe(1);
  expect(received[0]).toEqual({
    entityA,
    entityB,
    aColliderId: 1,
    bColliderId: 2,
    started: true,
  });
});

it("a frame with count 0 emits nothing", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "empty-frame-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  const received: CollisionContact[] = [];
  await listenContacts(engine, received);
  let collisionCalls = 0;
  engine.hooks.hook("physics:collision", () => {
    collisionCalls += 1;
  });
  box.frames.push(undefined);
  await update(engine);
  box.frames.push({ view: new DataView(new ArrayBuffer(0)), count: 0 });
  await update(engine);
  expect(received.length).toBe(0);
  expect(collisionCalls).toBe(0);
  expect(box.contactBatches.length).toBe(0);
  box.frames.push(frame16([[1, 2, 7, 8, true]]));
  await update(engine);
  expect(received.length).toBe(1);
  expect(received[0]).toEqual({
    entityA,
    entityB,
    aColliderId: 7,
    bColliderId: 8,
    started: true,
  });
});

it("a sensor enter and exit fire once per transition", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "sensor-transition-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  box.sensors.set(1, 4);
  const entered: bigint[] = [];
  const exited: bigint[] = [];
  await engine.run(() => {
    api.onSensorEnter(4, (entityId) => {
      entered.push(entityId);
    });
    api.onSensorExit(4, (entityId) => {
      exited.push(entityId);
    });
  });
  const sensorHooks: Array<{ entityId: bigint; sensorId: number; state: SensorState }> = [];
  engine.hooks.hook("physics:sensor:changed", (entityId, sensorId, state) => {
    sensorHooks.push({
      entityId,
      sensorId,
      state: { contactCount: state.contactCount, isActive: state.isActive },
    });
  });
  box.frames.push(
    frame16([
      [1, 2, 4, 1, true],
      [1, 2, 4, 1, true],
    ]),
  );
  await update(engine);
  expect(sensorHooks).toEqual([
    { entityId: entityA, sensorId: 4, state: { contactCount: 1, isActive: true } },
  ]);
  expect(entered).toEqual([entityA]);
  expect(exited).toEqual([]);
  box.frames.push(frame16([[1, 2, 4, 1, false]]));
  await update(engine);
  expect(exited).toEqual([]);
  expect(sensorHooks.length).toBe(1);
  box.frames.push(frame16([[1, 2, 4, 1, false]]));
  await update(engine);
  expect(exited).toEqual([entityA]);
  expect(sensorHooks).toEqual([
    { entityId: entityA, sensorId: 4, state: { contactCount: 1, isActive: true } },
    { entityId: entityA, sensorId: 4, state: { contactCount: 0, isActive: false } },
  ]);
  box.frames.push(frame16([[1, 2, 4, 1, false]]));
  await update(engine);
  expect(exited).toEqual([entityA]);
  expect(sensorHooks.length).toBe(2);
  box.frames.push(frame16([[1, 2, 4, 1, true]]));
  await update(engine);
  expect(entered).toEqual([entityA, entityA]);
  expect(sensorHooks.length).toBe(3);
  expect(sensorHooks[2]?.state).toEqual({ contactCount: 1, isActive: true });
});

it("an id the adapter does not accept never changes sensor state", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "rejected-sensor-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  box.sensors.set(1, 3);
  const entered: bigint[] = [];
  await engine.run(() => {
    api.onSensorEnter(3, (entityId) => {
      entered.push(entityId);
    });
  });
  const changed: bigint[] = [];
  engine.hooks.hook("physics:sensor:changed", (entityId) => {
    changed.push(entityId);
  });
  box.frames.push(frame16([[1, 2, 3, 3, true]]));
  await update(engine);
  expect(entered).toEqual([entityA]);
  expect(changed).toEqual([entityA]);
});

it("a rejected physics:collision handler is reported, not thrown", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "reject-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  const events: GwenErrorPayload[] = [];
  const reported = new Promise<void>((resolve) => {
    engine.errors.on((event) => {
      events.push(event);
      if (event.code === "CORE:PLUGIN_RUNTIME_ERROR") resolve();
    });
  });
  engine.hooks.hook("physics:collision", () => Promise.reject(new Error("collision hook failed")));
  box.frames.push(frame16([[1, 2, 7, 8, true]]));
  let threw = false;
  try {
    await update(engine);
  } catch {
    threw = true;
  }
  await reported;
  expect(threw).toBe(false);
  const hit = events.find((event) => event.code === "CORE:PLUGIN_RUNTIME_ERROR");
  expect(hit?.code).toBe("CORE:PLUGIN_RUNTIME_ERROR");
  expect(hit?.message).toBe("collision hook failed");
  expect(hit?.source).toBe("reject-plugin");
});

it("onContacts receives the resolved contacts after the hooks", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "on-contacts-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  const received: CollisionContact[] = [];
  await listenContacts(engine, received, box.order);
  box.frames.push(frame16([[1, 2, 7, 8, true]]));
  await update(engine);
  expect(box.order).toEqual(["onContact", "onContacts"]);
  expect(box.contactBatches.length).toBe(1);
  expect(box.contactBatches[0]).toEqual([
    {
      entityA,
      entityB,
      aColliderId: 7,
      bColliderId: 8,
      started: true,
    },
  ]);
  expect(box.contactBatches[0]).toEqual(received);
});

it("makeAdapter receives a sensor tracker that reflects the dispatched transitions", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  let tracker: SensorRead | undefined;
  await usePlugin(engine, "tracker-plugin", box, (sensors) => {
    tracker = sensors;
  });
  const sensors = tracker;
  expect(sensors).toBeDefined();
  expect(typeof sensors?.read).toBe("function");
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  box.sensors.set(1, 4);
  box.frames.push(frame16([[1, 2, 4, 1, true]]));
  await update(engine);
  expect(sensors?.read(entityA, 4)).toEqual({ contactCount: 1, isActive: true });
  box.frames.push(frame16([[1, 2, 4, 1, false]]));
  await update(engine);
  expect(sensors?.read(entityA, 4)).toEqual({ contactCount: 0, isActive: false });
});

it("an entity destroyed mid-overlap loses its sensor state", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  let tracker: SensorRead | undefined;
  await usePlugin(engine, "destroy-sensor-plugin", box, (sensors) => {
    tracker = sensors;
  });
  const sensors = tracker;
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  box.sensors.set(1, 4);
  const exited: bigint[] = [];
  await engine.run(() => {
    api.onSensorExit(4, (entityId) => {
      exited.push(entityId);
    });
  });
  const changed: bigint[] = [];
  engine.hooks.hook("physics:sensor:changed", (entityId) => {
    changed.push(entityId);
  });
  box.frames.push(frame16([[1, 2, 4, 1, true]]));
  await update(engine);
  expect(sensors?.read(entityA, 4)).toEqual({ contactCount: 1, isActive: true });
  const changedBeforeDestroy = changed.length;
  await engine.hooks.callHook("entity:destroy", entityA);
  expect(sensors?.read(entityA, 4)).toEqual({ contactCount: 0, isActive: false });
  expect(changed.length).toBe(changedBeforeDestroy);
  expect(exited).toEqual([]);
});

it("a sensor transition fires the registry callbacks before the physics:sensor:changed hook", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "sensor-order-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  box.sensors.set(1, 4);
  const order: string[] = [];
  await engine.run(() => {
    api.onSensorEnter(4, () => {
      order.push("enter");
    });
    api.onSensorExit(4, () => {
      order.push("exit");
    });
  });
  engine.hooks.hook("physics:sensor:changed", (_entityId, _sensorId, state) => {
    order.push(state.isActive ? "hook-enter" : "hook-exit");
  });
  box.frames.push(frame16([[1, 2, 4, 1, true]]));
  await update(engine);
  expect(order).toEqual(["enter", "hook-enter"]);
  box.frames.push(frame16([[1, 2, 4, 1, false]]));
  await update(engine);
  expect(order).toEqual(["enter", "hook-enter", "exit", "hook-exit"]);
});

it("a frame whose slots have no owner does not call physics:collision or onContacts", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "unowned-frame-plugin", box);
  const entityA = engine.createEntity();
  box.owners.set(1, entityA);
  box.sensors.set(1, 4);
  const entered: bigint[] = [];
  await engine.run(() => {
    api.onSensorEnter(4, (entityId) => {
      entered.push(entityId);
    });
  });
  let collisionCalls = 0;
  engine.hooks.hook("physics:collision", () => {
    collisionCalls += 1;
  });
  const received: CollisionContact[] = [];
  await listenContacts(engine, received);
  box.frames.push(frame16([[1, 2, 4, 9, true]]));
  await update(engine);
  expect(entered).toEqual([entityA]);
  expect(collisionCalls).toBe(0);
  expect(received.length).toBe(0);
  expect(box.contactBatches.length).toBe(0);
});

it("a sensor on a slot with no owner never changes state", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "unowned-sensor-plugin", box);
  box.sensors.set(4, 4);
  const entered: bigint[] = [];
  await engine.run(() => {
    api.onSensorEnter(4, (entityId) => {
      entered.push(entityId);
    });
  });
  const changed: bigint[] = [];
  engine.hooks.hook("physics:sensor:changed", (entityId) => {
    changed.push(entityId);
  });
  box.frames.push(frame16([[4, 5, 4, 1, true]]));
  await update(engine);
  expect(changed).toEqual([]);
  expect(entered).toEqual([]);
});

it("a rejected physics:sensor:changed handler is reported, not thrown", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "reject-sensor-plugin", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  box.sensors.set(1, 4);
  const events: GwenErrorPayload[] = [];
  const reported = new Promise<void>((resolve) => {
    engine.errors.on((event) => {
      events.push(event);
      if (event.code === "CORE:PLUGIN_RUNTIME_ERROR") resolve();
    });
  });
  engine.hooks.hook("physics:sensor:changed", () =>
    Promise.reject(new Error("sensor hook failed")),
  );
  box.frames.push(frame16([[1, 2, 4, 1, true]]));
  let threw = false;
  try {
    await update(engine);
  } catch {
    threw = true;
  }
  await reported;
  expect(threw).toBe(false);
  const hit = events.find((event) => event.code === "CORE:PLUGIN_RUNTIME_ERROR");
  expect(hit?.code).toBe("CORE:PLUGIN_RUNTIME_ERROR");
  expect(hit?.message).toBe("sensor hook failed");
  expect(hit?.source).toBe("reject-sensor-plugin");
});

it("a callback that removes an entity's callbacks mid-frame still delivers the contact to the next listener", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, "remove-mid-frame", box);
  const entityE = engine.createEntity();
  const other = engine.createEntity();
  box.owners.set(1, entityE);
  box.owners.set(2, other);
  const registry = api.createContactRegistry().get(engine);
  expect(typeof registry.removeEntity).toBe("function");
  if (typeof registry.removeEntity !== "function") return;
  const order: string[] = [];
  await engine.run(() => {
    api.onContact(() => {
      order.push("a");
      registry.removeEntity(entityE);
    }, entityE);
    api.onContact(() => {
      order.push("b");
    }, entityE);
  });
  box.frames.push(frame16([[1, 2, 7, 8, true]]));
  await update(engine);
  expect(order).toEqual(["a", "b"]);
  expect(registry.entries.length).toBe(0);
});

it("a manual sensor update is read back and forgotten with the entity", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  let tracker: SensorRead | undefined;
  await usePlugin(engine, "manual-sensor", box, (sensors) => {
    tracker = sensors;
  });
  const sensors = tracker;
  const updateSensor = sensors?.update;
  expect(typeof updateSensor).toBe("function");
  if (typeof updateSensor !== "function" || sensors === undefined) return;
  const entity = engine.createEntity();
  updateSensor(entity, 8, false);
  expect(sensors.read(entity, 8)).toEqual({ contactCount: 0, isActive: false });
  updateSensor(entity, 4, true);
  expect(sensors.read(entity, 4)).toEqual({ contactCount: 1, isActive: true });
  updateSensor(entity, 4, true);
  expect(sensors.read(entity, 4)).toEqual({ contactCount: 2, isActive: true });
  updateSensor(entity, 4, false);
  expect(sensors.read(entity, 4)).toEqual({ contactCount: 1, isActive: true });
  await engine.hooks.callHook("entity:destroy", entity);
  expect(sensors.read(entity, 4)).toEqual({ contactCount: 0, isActive: false });
});

it("a manual sensor update and the dispatch share one count", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  let tracker: SensorRead | undefined;
  await usePlugin(engine, "shared-count", box, (sensors) => {
    tracker = sensors;
  });
  const sensors = tracker;
  const updateSensor = sensors?.update;
  expect(typeof updateSensor).toBe("function");
  if (typeof updateSensor !== "function" || sensors === undefined) return;
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  box.sensors.set(1, 4);
  const entered: bigint[] = [];
  await engine.run(() => {
    api.onSensorEnter(4, (entityId) => {
      entered.push(entityId);
    });
    updateSensor(entityA, 4, true);
  });
  expect(entered).toEqual([]);
  expect(sensors.read(entityA, 4)).toEqual({ contactCount: 1, isActive: true });
  box.frames.push(frame16([[1, 2, 4, 1, true]]));
  await update(engine);
  expect(sensors.read(entityA, 4)).toEqual({ contactCount: 2, isActive: true });
  expect(entered).toEqual([]);
});

it("a manual absolute sensor update is read back and forgotten with the entity", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  let tracker: SensorRead | undefined;
  await usePlugin(engine, "absolute-set", box, (sensors) => {
    tracker = sensors;
  });
  const sensors = tracker;
  expect(sensors).toBeDefined();
  if (sensors === undefined) return;
  const entity = engine.createEntity();
  const other = engine.createEntity();
  const write = sensors.set;
  if (typeof write === "function") {
    write(entity, 4, { contactCount: 2, isActive: true });
    write(entity, 7, { contactCount: 0, isActive: true });
    write(entity, 8, { contactCount: 3, isActive: false });
    write(other, 4, { contactCount: 1, isActive: true });
  }
  expect(sensors.read(entity, 4)).toEqual({ contactCount: 2, isActive: true });
  expect(sensors.read(entity, 7)).toEqual({ contactCount: 0, isActive: true });
  expect(sensors.read(entity, 8)).toEqual({ contactCount: 3, isActive: false });
  expect(sensors.read(other, 4)).toEqual({ contactCount: 1, isActive: true });
  await engine.hooks.callHook("entity:destroy", entity);
  expect(sensors.read(entity, 4)).toEqual({ contactCount: 0, isActive: false });
  expect(sensors.read(entity, 7)).toEqual({ contactCount: 0, isActive: false });
  expect(sensors.read(other, 4)).toEqual({ contactCount: 1, isActive: true });
});

it("an absolute update changes the next transition", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  let tracker: SensorRead | undefined;
  await usePlugin(engine, "absolute-transition", box, (sensors) => {
    tracker = sensors;
  });
  const sensors = tracker;
  expect(sensors).toBeDefined();
  if (sensors === undefined) return;
  const entity = engine.createEntity();
  const other = engine.createEntity();
  box.owners.set(1, entity);
  box.owners.set(2, other);
  box.sensors.set(1, 4);
  const write = sensors.set;
  if (typeof write === "function") write(entity, 4, { contactCount: 0, isActive: true });
  expect(sensors.read(entity, 4)).toEqual({ contactCount: 0, isActive: true });
  const exited: bigint[] = [];
  const reported: SensorState[] = [];
  await engine.run(() => {
    api.onSensorExit(4, (entityId) => {
      exited.push(entityId);
    });
  });
  engine.hooks.hook("physics:sensor:changed", (_entityId, _sensorId, state) => {
    reported.push({ contactCount: state.contactCount, isActive: state.isActive });
  });
  box.frames.push(frame16([[1, 2, 4, 1, false]]));
  await update(engine);
  expect(exited).toEqual([entity]);
  expect(reported).toEqual([{ contactCount: 0, isActive: false }]);
  expect(sensors.read(entity, 4)).toEqual({ contactCount: 0, isActive: false });
  const entered: bigint[] = [];
  await engine.run(() => {
    api.onSensorEnter(4, (entityId) => {
      entered.push(entityId);
    });
  });
  if (typeof write === "function") write(entity, 4, { contactCount: 1, isActive: true });
  box.frames.push(frame16([[1, 2, 4, 1, true]]));
  await update(engine);
  expect(sensors.read(entity, 4)).toEqual({ contactCount: 2, isActive: true });
  expect(entered).toEqual([]);
});

/** One contact of two owned slots, and what a spy sees in `args[0]` of `physics:collision`. */
async function spied(name: string) {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  await usePlugin(engine, name, box);
  box.owners.set(1, engine.createEntity());
  box.owners.set(2, engine.createEntity());
  const lists: (readonly CollisionContact[])[] = [];
  const atBefore: number[] = [];
  const atAfter: number[] = [];
  engine.hooks.beforeEach((event) => {
    if (event.name !== "physics:collision") return;
    lists.push(event.args[0]);
    atBefore.push(event.args[0].length);
  });
  engine.hooks.afterEach((event) => {
    if (event.name === "physics:collision") atAfter.push(event.args[0].length);
  });
  const step = async () => {
    box.frames.push(frame16([[1, 2, 7, 8, true]]));
    await update(engine);
  };
  /** The lengths of the calls since the last read: `[at each beforeEach, at each afterEach]`. */
  const last = () => [atBefore.splice(0), atAfter.splice(0)];
  return { engine, box, lists, step, last };
}

it("a spy sees what consumers ask", async () => {
  const { engine, box, lists, step, last } = await spied("asked-list");
  const onContacts = box.adapter.onContacts;
  delete box.adapter.onContacts;
  await step();
  const none = last();
  const off = engine.run(() => api.onContact(() => {}));
  await step();
  const onContactOnly = last();
  off();
  box.adapter.onContacts = onContacts;
  await step();
  const onContactsOnly = last();
  delete box.adapter.onContacts;
  let got: readonly CollisionContact[] = [];
  const unhook = engine.hooks.hook("physics:collision", (contacts) => {
    got = contacts;
  });
  await step();
  const hooked = { sameArray: got === lists.at(-1), calls: last() };
  unhook();
  await step();

  // Without a listener, one call: the empty frozen list of the question. With one, the call
  // itself comes inside it, so the spies see two.
  const asked = [[0], [0]];
  expect({ none, onContactOnly, onContactsOnly, hooked, gone: last() }).toEqual({
    none: asked,
    onContactOnly: asked,
    onContactsOnly: asked,
    hooked: {
      sameArray: true,
      calls: [
        [0, 1],
        [1, 0],
      ],
    },
    gone: asked,
  });
  expect(lists.filter((list) => list.length === 0).every((list) => Object.isFrozen(list))).toBe(
    true,
  );
});

it("onContacts alone is a consumer", async () => {
  const { box, step, last } = await spied("on-contacts-alone");
  await step();
  const given = { batch: box.contactBatches.at(-1)?.length, spy: last() };
  delete box.adapter.onContacts;
  await step();

  expect({ given, batches: box.contactBatches.length, gone: last() }).toEqual({
    given: { batch: 1, spy: [[0], [0]] },
    batches: 1,
    gone: [[0], [0]],
  });
});

it("onContacts gets the array of the hook", async () => {
  const { engine, box, step, lists, last } = await spied("shared-array");
  let given: readonly CollisionContact[] | undefined;
  box.adapter.onContacts = (contacts) => {
    given = contacts;
  };
  engine.hooks.hook("physics:collision", () => {});
  await step();

  // The question comes first: the last list a `beforeEach` sees is the one of the call.
  // The call is inside the question: `beforeEach` sees empty then full, `afterEach` the reverse.
  expect([given === lists.at(-1), given?.length, last()]).toEqual([
    true,
    1,
    [
      [0, 1],
      [1, 0],
    ],
  ]);
});

it("onContact alone is a consumer", async () => {
  const { engine, box, step, last } = await spied("on-contact-alone");
  delete box.adapter.onContacts;
  const received: CollisionContact[] = [];
  const off = engine.run(() => api.onContact((contact) => void received.push(contact)));
  await step();
  const given = { received: received.length, spy: last() };
  off();
  await step();

  expect({ given, received: received.length, gone: last() }).toEqual({
    given: { received: 1, spy: [[0], [0]] },
    received: 1,
    gone: [[0], [0]],
  });
});

it("an unheard sensor hook runs once a step", async () => {
  const engine = await openEngine();
  const box = harness(LAYOUT_16);
  delete box.adapter.onContacts;
  await usePlugin(engine, "unheard-sensor", box);
  const entityA = engine.createEntity();
  const entityB = engine.createEntity();
  box.owners.set(1, entityA);
  box.owners.set(2, entityB);
  box.sensors.set(1, 4);
  box.sensors.set(2, 4);
  let calls: unknown[] = [];
  const contacts: number[] = [];
  engine.hooks.beforeEach((event) => {
    if (event.name === "physics:sensor:changed") calls.push([...event.args]);
    if (event.name === "physics:collision") contacts.push(event.args[0].length);
  });
  /** Both sides flip: a start, then an end. The calls of that step. */
  const flip = async (started: boolean) => {
    calls = [];
    box.frames.push(frame16([[1, 2, 4, 4, started]]));
    await update(engine);
    return calls.length;
  };

  const unheard = await flip(true);
  const first = calls[0];
  const kept: SensorState[] = [];
  const unhook = engine.hooks.hook("physics:sensor:changed", (_entityId, _sensorId, state) => {
    kept.push(state);
  });
  const hooked = await flip(false);
  unhook();
  const off = engine.run(() => api.onSensorEnter(4, () => {}));
  const entered = await flip(true);
  off();
  const gone = await flip(false);

  expect({ unheard, first, hooked, kept, entered, gone, contacts }).toEqual({
    unheard: 1,
    first: [entityA, 4, { contactCount: 1, isActive: true }],
    // The first transition of a step is seen twice: the question, then the call.
    hooked: 3,
    // A new object per flip: the next start wrote none of them.
    kept: [
      { contactCount: 0, isActive: false },
      { contactCount: 0, isActive: false },
    ],
    entered: 2,
    gone: 1,
    contacts: [0, 0, 0, 0],
  });
  expect(kept[0]).not.toBe(kept[1]);
});
