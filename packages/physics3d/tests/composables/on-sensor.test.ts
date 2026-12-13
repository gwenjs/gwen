import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { defineComponent, GwenContextError, Types, type GwenEngine } from "#gwen/core";
import { defineActor, definePrefab } from "#gwen/actor";
import { createRealEngine } from "@gwenjs/core/testing";
import { createEntityId } from "@gwenjs/schema";
import { createSensorRegistry } from "@gwenjs/physics-core";
import { Physics3DPlugin } from "../../src/plugin/index";
import "../../src/augment";
import {
  onSensorEnter,
  onSensorExit,
  _dispatchSensorEnter,
  _dispatchSensorExit,
  _clearSensorCallbacks,
  clearEngineSensors,
} from "../../src/composables/on-sensor.js";

describe("onSensorEnter / onSensorExit", () => {
  let engine: GwenEngine;

  beforeEach(async () => {
    engine = await createEngine();
    engine.activate();
    clearEngineSensors(engine);
  });

  afterEach(async () => {
    engine.deactivate();
    await engine.stop();
  });

  it("onSensorEnter callback triggered by _dispatchSensorEnter with matching sensorId", () => {
    const received: bigint[] = [];
    onSensorEnter(10, (id) => received.push(id));
    _dispatchSensorEnter(10, createEntityId(42, 0));
    expect(received).toEqual([createEntityId(42, 0)]);
  });

  it("onSensorExit callback triggered by _dispatchSensorExit with matching sensorId", () => {
    const received: bigint[] = [];
    onSensorExit(20, (id) => received.push(id));
    _dispatchSensorExit(20, createEntityId(99, 0));
    expect(received).toEqual([createEntityId(99, 0)]);
  });

  it("enter callbacks only triggered for matching sensorId", () => {
    let triggeredA = false;
    let triggeredB = false;
    onSensorEnter(1, () => {
      triggeredA = true;
    });
    onSensorEnter(2, () => {
      triggeredB = true;
    });
    _dispatchSensorEnter(1, createEntityId(0, 0));
    expect(triggeredA).toBe(true);
    expect(triggeredB).toBe(false);
  });

  it("exit callbacks only triggered for matching sensorId", () => {
    let triggeredA = false;
    let triggeredB = false;
    onSensorExit(100, () => {
      triggeredA = true;
    });
    onSensorExit(200, () => {
      triggeredB = true;
    });
    _dispatchSensorExit(200, createEntityId(0, 0));
    expect(triggeredA).toBe(false);
    expect(triggeredB).toBe(true);
  });

  it("multiple enter callbacks for the same sensor are all invoked", () => {
    let count = 0;
    onSensorEnter(5, () => count++);
    onSensorEnter(5, () => count++);
    _dispatchSensorEnter(5, createEntityId(0, 0));
    expect(count).toBe(2);
  });

  it("multiple exit callbacks for the same sensor are all invoked", () => {
    let count = 0;
    onSensorExit(7, () => count++);
    onSensorExit(7, () => count++);
    _dispatchSensorExit(7, createEntityId(0, 0));
    expect(count).toBe(2);
  });

  it("dispatch on unregistered sensorId does not throw", () => {
    expect(() => _dispatchSensorEnter(999, createEntityId(0, 0))).not.toThrow();
    expect(() => _dispatchSensorExit(999, createEntityId(0, 0))).not.toThrow();
  });

  it("callbacks removed after _clearSensorCallbacks()", () => {
    let invoked = false;
    onSensorEnter(1, () => {
      invoked = true;
    });
    _clearSensorCallbacks(1);
    _dispatchSensorEnter(1, createEntityId(0, 0));
    expect(invoked).toBe(false);
  });

  it("entityId is passed as bigint to enter callback", () => {
    let received: bigint | undefined;
    onSensorEnter(3, (id) => {
      received = id;
    });
    _dispatchSensorEnter(3, createEntityId(1234, 0));
    expect(received).toBe(createEntityId(1234, 0));
    expect(typeof received).toBe("bigint");
  });

  it("onSensorEnter returns an unregister function that removes the callback", () => {
    let count = 0;
    const unregister = onSensorEnter(10, () => count++);
    _dispatchSensorEnter(10, createEntityId(1, 0));
    expect(count).toBe(1);
    unregister();
    _dispatchSensorEnter(10, createEntityId(1, 0));
    expect(count).toBe(1); // no additional invocation
  });

  it("onSensorExit returns an unregister function that removes the callback", () => {
    let count = 0;
    const unregister = onSensorExit(20, () => count++);
    _dispatchSensorExit(20, createEntityId(1, 0));
    expect(count).toBe(1);
    unregister();
    _dispatchSensorExit(20, createEntityId(1, 0));
    expect(count).toBe(1); // no additional invocation
  });

  it("calling enter unregister twice does not throw", () => {
    const unregister = onSensorEnter(99, () => {});
    unregister();
    expect(() => unregister()).not.toThrow();
  });

  it("calling exit unregister twice does not throw", () => {
    const unregister = onSensorExit(99, () => {});
    unregister();
    expect(() => unregister()).not.toThrow();
  });

  it("onSensorEnter receives an enter emitted through the physics-core sensor registry", () => {
    const entity = engine.createEntity();
    const received: bigint[] = [];
    onSensorEnter(10, (id) => {
      received.push(id);
    });
    createSensorRegistry().get(engine).emit(10, entity, "enter");
    expect(received).toHaveLength(1);
    expect(received[0]).toBe(entity);
  });

  it("onSensorExit receives an exit emitted through the physics-core sensor registry", () => {
    const entity = engine.createEntity();
    const received: bigint[] = [];
    onSensorExit(20, (id) => {
      received.push(id);
    });
    createSensorRegistry().get(engine).emit(20, entity, "exit");
    expect(received).toHaveLength(1);
    expect(received[0]).toBe(entity);
  });

  it("a sensor callback that unsubscribes itself during dispatch does not skip the next callback", () => {
    const entity = engine.createEntity();
    const order: string[] = [];
    let dropA: () => void = () => undefined;
    dropA = onSensorEnter(11, () => {
      order.push("A");
      dropA();
    });
    onSensorEnter(11, () => {
      order.push("B");
    });
    _dispatchSensorEnter(11, entity);
    expect(order).toEqual(["A", "B"]);
    _dispatchSensorEnter(11, entity);
    expect(order).toEqual(["A", "B", "B"]);
  });

  it("scoped and unscoped callbacks of one sensor run in registration order", async () => {
    const order: string[] = [];
    const Tag = defineComponent({ name: "P3SensorOrderG1", schema: { x: Types.f32 } });
    const Prefab = definePrefab([{ def: Tag, defaults: { x: 0 } }]);
    const Actor = defineActor(Prefab, () => {
      onSensorEnter(8, () => {
        order.push("scoped");
      });
    });
    onSensorEnter(8, () => {
      order.push("unscoped");
    });
    await engine.use(Actor._plugin);
    const id = engine.run(() => Actor._plugin.spawn());
    _dispatchSensorEnter(8, id);
    expect(order).toEqual(["unscoped", "scoped"]);
  });
});

describe("onSensor engine isolation", () => {
  it("throws OUTSIDE_ENGINE when no engine is current", () => {
    expect(() => onSensorEnter(1, () => {})).toThrow(GwenContextError);
  });

  it("clears sensors on one engine only", async () => {
    const a = await createEngine();
    const b = await createEngine();
    try {
      let hits = 0;
      a.activate();
      onSensorEnter(4, () => {
        hits += 1;
      });
      a.deactivate();
      b.activate();
      onSensorEnter(4, () => {
        hits += 100;
      });
      clearEngineSensors(b);
      _dispatchSensorEnter(4, createEntityId(1, 0));
      expect(hits).toBe(0);
      b.deactivate();
      a.activate();
      _dispatchSensorEnter(4, createEntityId(1, 0));
      expect(hits).toBe(1);
      a.deactivate();
    } finally {
      await a.stop();
      await b.stop();
    }
  });

  it("drops destroyed entity sensors on A and keeps the same id on B", async () => {
    const handleA = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    const handleB = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    const a = handleA.engine;
    const b = handleB.engine;
    try {
      await a.use(Physics3DPlugin());
      await b.use(Physics3DPlugin());
      let hitsA = 0;
      let hitsB = 0;
      let orphanA = 0;
      let orphanB = 0;
      const Tag = defineComponent({ name: "P3SensorOwner", schema: { x: Types.f32 } });
      const Prefab = definePrefab([{ def: Tag, defaults: { x: 0 } }]);
      const Actor = defineActor(Prefab, () => {
        onSensorEnter(7, () => {
          hitsA += 1;
        });
        onSensorExit(7, () => {
          hitsA += 1;
        });
        // No collider for sensor 9. Only the shared destroy hook drops it
        // (`packages/physics-core/src/plugin.ts:97`).
        onSensorEnter(9, () => {
          orphanA += 1;
        });
      });
      await a.use(Actor._plugin);
      const id = a.run(() => Actor._plugin.spawn());
      const body = a.run(() => {
        const physics = a.inject("physics3d");
        return physics.createBody(id, {
          kind: "fixed",
          colliders: [
            {
              shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
              isSensor: true,
              colliderId: 7,
            },
          ],
        });
      });
      expect(body.kind).toBe("fixed");
      b.run(() => {
        onSensorEnter(7, () => {
          hitsB += 1;
        });
        onSensorExit(7, () => {
          hitsB += 1;
        });
        onSensorEnter(9, () => {
          orphanB += 1;
        });
      });
      a.run(() => {
        _dispatchSensorEnter(9, id);
      });
      expect(orphanA).toBe(1);
      a.destroyEntity(id);
      a.run(() => {
        _dispatchSensorEnter(7, createEntityId(1, 0));
        _dispatchSensorExit(7, createEntityId(1, 0));
        _dispatchSensorEnter(9, id);
      });
      b.run(() => {
        _dispatchSensorEnter(7, createEntityId(1, 0));
        _dispatchSensorExit(7, createEntityId(1, 0));
        _dispatchSensorEnter(9, createEntityId(1, 0));
      });
      expect(hitsA).toBe(0);
      expect(hitsB).toBe(2);
      expect(orphanA).toBe(1);
      expect(orphanB).toBe(1);
    } finally {
      await handleA.dispose();
      await handleB.dispose();
    }
  });
});
