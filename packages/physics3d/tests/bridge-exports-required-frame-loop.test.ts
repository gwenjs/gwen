/**
 * A physics3d bridge that lacks a frame-loop, event or sensor export throws a `TypeError` that
 * names the export. The plugin never answers `0`, skips the drain, or reads the JS tracker
 * instead of Rust. No real build lacks one of these exports (the golden lists all of them), so
 * the failure path hands the plugin a `partialBridge` fake; the present side stays covered by
 * `wasm-backend.test.ts`, `collision-events.test.ts` and the real-WASM files named in the PR.
 */
import { afterEach, describe, expect, it } from "vitest";
import { withSetupExports } from "./support/complete-bridge";
import { createEntityId } from "#gwen/core";
import type { EntityId } from "#gwen/core";
import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";

import { LayerRegistry } from "@gwenjs/physics-core";
import { normalizePhysics3DConfig } from "../src/config";
import type { Physics3DWasmBridge } from "../src/plugin/bridge";
import { createPluginContext, type PluginContext } from "../src/plugin/plugin-context";
import { createGetSensorState, createUpdateSensorState } from "../src/plugin/sensor-management";
import { Physics3DPlugin, type Physics3DAPI } from "../src/index";
import type { PhysicsSensorTracker, SensorState } from "@gwenjs/physics-core";
import type { Physics3DBodyHandle } from "../src/types/bodies";
import { fakeEngine } from "./support/fake-engine";
import { wasmBridgeService } from "./support/wasm-bridge";
import { partialBridge } from "./support/partial-bridge";

type ViewDesc = { name: string; ptr: () => number; length: () => number };

afterEach(() => {
  clearActiveEngine();
});

/** A `ctx.sensors` that keeps each pair as `set` gives it. */
function storedSensors(): PhysicsSensorTracker {
  const pairs = new Map<string, SensorState>();
  const none: SensorState = { contactCount: 0, isActive: false };
  return {
    read: (entityId, sensorId) => ({ ...(pairs.get(`${entityId}:${sensorId}`) ?? none) }),
    set: (entityId, sensorId, state) => void pairs.set(`${entityId}:${sensorId}`, { ...state }),
    update: () => {
      throw new Error("sensor management never counts");
    },
  };
}

/** The error a call raised, or `undefined` when it returned. */
function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

/** A `TypeError` whose message names the absent export. */
function expectNamedTypeError(err: unknown, exportName: string): void {
  expect(err).toBeInstanceOf(TypeError);
  if (!(err instanceof TypeError)) throw new Error("expected a TypeError");
  expect(err.message).toContain(exportName);
}

/** The exports a physics3d plugin needs to reach wasm mode. */
const BASE_EXPORTS: Partial<Physics3DWasmBridge> = {
  ...withSetupExports({}),
  physics3d_init: () => undefined,
  physics3d_step: () => undefined,
  physics3d_add_body: () => true,
  physics3d_get_cc_sab_ptr: () => 0,
};

/** One Physics3D plugin on a fake engine whose WASM bridge lists only `exports`. */
function startPlugin(exports: Partial<Physics3DWasmBridge>) {
  const record: Partial<Physics3DWasmBridge> = { ...BASE_EXPORTS, ...exports };
  const bridge = partialBridge(record);
  const memory = new WebAssembly.Memory({ initial: 1 });
  const runtime = wasmBridgeService(bridge, { memory });
  const services = new Map<string, unknown>();
  const hookMap = new Map<string, (...args: unknown[]) => unknown>();
  const views = new Map<string, ViewDesc>();
  const engine = fakeEngine({
    provide(name: string, value: unknown) {
      services.set(name, value);
    },
    tryInject: (name: string) => (name === "wasm:bridge" ? runtime : undefined),
    hooks: {
      hook: (name: string, callback: (...args: unknown[]) => unknown) => {
        hookMap.set(name, callback);
        return () => undefined;
      },
      callHook: () => undefined,
    },
    memory: {
      view: (desc: ViewDesc) => {
        views.set(desc.name, desc);
        return {
          name: desc.name,
          epoch: 0,
          get array() {
            return new DataView(memory.buffer, 0, 1024);
          },
          dispose() {},
        };
      },
    },
    isAlive: () => true,
    disposables: { add() {} },
  });
  setActiveEngine(engine);
  const plugin = Physics3DPlugin();
  return {
    record,
    memory,
    views,
    setup: () => {
      plugin.setup(engine);
      return services.get("physics3d") as Physics3DAPI; // boundary: the service map holds unknown values
    },
    frame: () => {
      hookMap.get("engine:before-update")?.(1 / 60);
      hookMap.get("engine:update")?.();
    },
  };
}

describe("a bridge that lacks a frame-loop export", () => {
  const slots = new Uint32Array([1]);
  const one = new Float32Array([1]);

  it("bulkStepKinematics throws a TypeError naming physics3d_bulk_step_kinematics", () => {
    const present = startPlugin({ physics3d_bulk_step_kinematics: () => 7 }).setup();
    expect(present.bulkStepKinematics(slots, one, one, one, 0.016)).toBe(7);

    const absent = startPlugin({});
    const api = absent.setup();
    delete absent.record.physics3d_bulk_step_kinematics;
    const err = caught(() => api.bulkStepKinematics(slots, one, one, one, 0.016));
    expectNamedTypeError(err, "physics3d_bulk_step_kinematics");
  });

  it("bulkStepKinematicRotations throws a TypeError naming physics3d_bulk_step_kinematic_rotations", () => {
    const present = startPlugin({ physics3d_bulk_step_kinematic_rotations: () => 5 }).setup();
    expect(present.bulkStepKinematicRotations(slots, one, one, one, 0.016)).toBe(5);

    const absent = startPlugin({});
    const api = absent.setup();
    delete absent.record.physics3d_bulk_step_kinematic_rotations;
    const err = caught(() => api.bulkStepKinematicRotations(slots, one, one, one, 0.016));
    expectNamedTypeError(err, "physics3d_bulk_step_kinematic_rotations");
  });

  it("the frame drain throws a TypeError naming physics3d_consume_events", () => {
    let drained = 0;
    const ring = {
      physics3d_get_collision_event_count: () => 1,
      physics3d_get_collision_events_ptr: () => 64,
    };
    const present = startPlugin({
      ...ring,
      physics3d_consume_events: () => {
        drained += 1;
      },
    });
    present.setup();
    present.frame();
    expect(drained).toBe(1);

    const absent = startPlugin(ring);
    absent.setup();
    delete absent.record.physics3d_consume_events;
    expectNamedTypeError(
      caught(() => absent.frame()),
      "physics3d_consume_events",
    );
  });

  it("the character controller view length throws a TypeError naming physics3d_get_max_cc_entities instead of guessing 32", () => {
    let max = 4;
    const started = startPlugin({
      physics3d_get_cc_sab_ptr: () => 128,
      physics3d_get_max_cc_entities: () => max,
    });
    started.setup();
    const ccState = started.views.get("physics3d:cc-state");
    if (ccState === undefined) throw new Error("expected the character controller view");
    const four = ccState.length();
    max = 2;
    expect(ccState.length() * 2).toBe(four);

    delete started.record.physics3d_get_max_cc_entities;
    expectNamedTypeError(
      caught(() => ccState.length()),
      "physics3d_get_max_cc_entities",
    );
  });

  it("the character controller view pointer throws a TypeError naming physics3d_get_cc_sab_ptr when the live bridge lost it", () => {
    const started = startPlugin({ physics3d_get_cc_sab_ptr: () => 128 });
    started.setup();
    const ccState = started.views.get("physics3d:cc-state");
    if (ccState === undefined) throw new Error("expected the character controller view");
    expect(ccState.ptr()).toBe(128);

    delete started.record.physics3d_get_cc_sab_ptr;
    expectNamedTypeError(
      caught(() => ccState.ptr()),
      "physics3d_get_cc_sab_ptr",
    );
  });
});

describe("a bridge that lacks a collision event export", () => {
  it("the event count is required: an absent physics3d_get_collision_event_count throws a TypeError", () => {
    const started = startPlugin({
      physics3d_get_collision_events_ptr: () => 64,
      physics3d_consume_events: () => undefined,
    });
    started.setup();
    delete started.record.physics3d_get_collision_event_count;
    expectNamedTypeError(
      caught(() => started.frame()),
      "physics3d_get_collision_event_count",
    );
  });

  it("the event pointer is required: an absent physics3d_get_collision_events_ptr throws a TypeError", () => {
    const started = startPlugin({
      physics3d_get_collision_event_count: () => 1,
      physics3d_consume_events: () => undefined,
    });
    started.setup();
    delete started.record.physics3d_get_collision_events_ptr;
    expectNamedTypeError(
      caught(() => started.frame()),
      "physics3d_get_collision_events_ptr",
    );
  });

  it("the event view length and pointer throw a TypeError when the live bridge lost the pointer", () => {
    const started = startPlugin({
      physics3d_get_collision_event_count: () => 1,
      physics3d_get_collision_events_ptr: () => 64,
      physics3d_consume_events: () => undefined,
    });
    started.setup();
    started.frame();
    const events = started.views.get("physics3d:collision-events");
    if (events === undefined) throw new Error("expected the collision event view");
    expect(events.ptr()).toBe(64);
    expect(events.length()).toBeGreaterThan(0);

    delete started.record.physics3d_get_collision_events_ptr;
    expectNamedTypeError(
      caught(() => events.ptr()),
      "physics3d_get_collision_events_ptr",
    );
    expectNamedTypeError(
      caught(() => events.length()),
      "physics3d_get_collision_events_ptr",
    );
  });
});

describe("a bridge that lacks a sensor export", () => {
  const SLOT = 5;
  const ENTITY: EntityId = createEntityId(SLOT, 0);

  function sensorContext(exports: Partial<Physics3DWasmBridge>): PluginContext {
    const bridge = partialBridge(exports);
    const cfg = normalizePhysics3DConfig({});
    const ctx = createPluginContext(cfg, new LayerRegistry(), fakeEngine({}));
    ctx.backendMode = "wasm";
    ctx.wasmBridge = bridge;
    const handle: Physics3DBodyHandle = {
      bodyId: ctx.nextBodyId++,
      entityId: ENTITY,
      kind: "dynamic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
    };
    ctx.bodyByEntity.set(SLOT, handle);
    return ctx;
  }

  it("getSensorState throws a TypeError naming physics3d_get_sensor_state instead of reading the JS tracker", () => {
    const sensors = storedSensors();
    sensors.set(ENTITY, 1, { contactCount: 9, isActive: true });

    const present = sensorContext({ physics3d_get_sensor_state: () => 3n | (1n << 32n) });
    expect(createGetSensorState(present, sensors)(ENTITY, 1)).toEqual({
      contactCount: 3,
      isActive: true,
    });

    const absent = sensorContext({});
    const err = caught(() => createGetSensorState(absent, sensors)(ENTITY, 1));
    expectNamedTypeError(err, "physics3d_get_sensor_state");
  });

  it("updateSensorState throws a TypeError naming physics3d_update_sensor_state and leaves the tracker as it was", () => {
    const sensors = storedSensors();
    sensors.set(ENTITY, 1, { contactCount: 4, isActive: false });

    const calls: number[] = [];
    const present = sensorContext({
      physics3d_update_sensor_state: (_slot, _id, _on, count) => {
        calls.push(count);
      },
    });
    createUpdateSensorState(present, sensors)(ENTITY, 1, true, 2);
    expect(calls).toEqual([2]);
    sensors.set(ENTITY, 1, { contactCount: 4, isActive: false });

    const absent = sensorContext({});
    const err = caught(() => createUpdateSensorState(absent, sensors)(ENTITY, 1, true, 2));
    expectNamedTypeError(err, "physics3d_update_sensor_state");
    expect(sensors.read(ENTITY, 1)).toEqual({ contactCount: 4, isActive: false });
  });
});
