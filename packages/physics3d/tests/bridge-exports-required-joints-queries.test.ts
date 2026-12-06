/**
 * A physics3d bridge that lacks a joint export, the `castRay`, `castShape` or `projectPoint`
 * export, or a pathfinding export throws a `TypeError` that names the export. The plugin never
 * answers with a dummy joint, a miss, an empty path or a skipped call. No real build lacks one of
 * these exports (the golden lists all of them), so each test hands the plugin sub-modules a
 * `partialBridge` fake: first with the export (the call reaches it), then without (it throws).
 * `overlapShape` is covered by `bridge-exports-required-overlap.test.ts` and, on the real engine,
 * by `packages/core/tests/integration-wasm/physics3d-overlap-shape.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { createEntityId } from "@gwenjs/core";
import type { EntityId } from "@gwenjs/core";

import { buildLayerRegistry, normalizePhysics3DConfig } from "../src/config";
import type { Physics3DBridgeRuntime, Physics3DWasmBridge } from "../src/plugin/bridge";
import { createJointMethods } from "../src/plugin/joint-management";
import { createPathfindingMethods } from "../src/plugin/pathfinding-service";
import { createPluginContext } from "../src/plugin/plugin-context";
import { createSpatialQueryMethods } from "../src/plugin/spatial-queries";
import type { Physics3DBodyHandle } from "../src/types";
import { fakeEngine } from "./support/fake-engine";
import { partialBridge } from "./support/partial-bridge";

const SLOT_A = 5;
const SLOT_B = 6;
const ENTITY_A: EntityId = createEntityId(SLOT_A, 0);
const ENTITY_B: EntityId = createEntityId(SLOT_B, 0);
const ORIGIN = { x: 0, y: 0, z: 0 };
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const DOWN = { x: 0, y: -1, z: 0 };
const BALL = { type: "sphere", radius: 1 } as const;

/** A wasm-mode context whose bridge lists only `exports`, with one body per entity above. */
function makeContext(exports: Partial<Physics3DWasmBridge>) {
  const bridge = partialBridge(exports);
  const cfg = normalizePhysics3DConfig({});
  const ctx = createPluginContext(cfg, buildLayerRegistry(cfg.layers), fakeEngine({}));
  const memory = new WebAssembly.Memory({ initial: 1 });
  const runtime: Physics3DBridgeRuntime = {
    variant: "physics3d",
    getPhysicsBridge: () => bridge,
    getLinearMemory: () => memory,
    allocSharedBuffer: () => 0,
    freeSharedBuffer: () => {},
    getEntityGeneration: () => 0,
  };
  ctx.backendMode = "wasm";
  ctx.wasmBridge = bridge;
  ctx.bridgeRuntime = runtime;
  for (const [slot, entityId] of [
    [SLOT_A, ENTITY_A],
    [SLOT_B, ENTITY_B],
  ] as const) {
    const handle: Physics3DBodyHandle = {
      bodyId: ctx.nextBodyId++,
      entityId,
      kind: "dynamic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
    };
    ctx.bodyByEntity.set(slot, handle);
  }
  return { ctx, memory };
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

/** An export that keeps its arguments in `calls` and answers `true`, as the joint commands do. */
function recorder(calls: unknown[][]): (...args: unknown[]) => boolean {
  return (...args) => {
    calls.push(args);
    return true;
  };
}

type JointApi = ReturnType<typeof createJointMethods>;

describe("a bridge that lacks a joint export", () => {
  const ends = { bodyA: ENTITY_A, bodyB: ENTITY_B };
  const addRows: [string, string, Partial<Physics3DWasmBridge>, (api: JointApi) => number][] = [
    [
      "addFixedJoint",
      "physics3d_add_fixed_joint",
      { physics3d_add_fixed_joint: () => 7 },
      (api) => api.addFixedJoint(ends),
    ],
    [
      "addRevoluteJoint",
      "physics3d_add_revolute_joint",
      { physics3d_add_revolute_joint: () => 7 },
      (api) => api.addRevoluteJoint(ends),
    ],
    [
      "addPrismaticJoint",
      "physics3d_add_prismatic_joint",
      { physics3d_add_prismatic_joint: () => 7 },
      (api) => api.addPrismaticJoint(ends),
    ],
    [
      "addBallJoint",
      "physics3d_add_ball_joint",
      { physics3d_add_ball_joint: () => 7 },
      (api) => api.addBallJoint(ends),
    ],
    [
      "addSpringJoint",
      "physics3d_add_spring_joint",
      { physics3d_add_spring_joint: () => 7 },
      (api) => api.addSpringJoint({ ...ends, restLength: 1, stiffness: 2, damping: 3 }),
    ],
  ];

  it.each(addRows)(
    "%s throws a TypeError naming %s instead of returning a dummy joint",
    (_method, exportName, present, add) => {
      expect(add(createJointMethods(makeContext(present).ctx))).toBe(7);

      const err = caught(() => add(createJointMethods(makeContext({}).ctx)));
      expectNamedTypeError(err, exportName);
    },
  );

  const commandRows: [
    string,
    string,
    (calls: unknown[][]) => Partial<Physics3DWasmBridge>,
    (api: JointApi) => void,
    unknown[],
  ][] = [
    [
      "removeJoint",
      "physics3d_remove_joint",
      (calls) => ({ physics3d_remove_joint: recorder(calls) }),
      (api) => api.removeJoint(3),
      [3],
    ],
    [
      "setJointMotorVelocity",
      "physics3d_set_joint_motor_velocity",
      (calls) => ({ physics3d_set_joint_motor_velocity: recorder(calls) }),
      (api) => api.setJointMotorVelocity(3, 1.5, 9),
      [3, 1.5, 9],
    ],
    [
      "setJointMotorPosition",
      "physics3d_set_joint_motor_position",
      (calls) => ({ physics3d_set_joint_motor_position: recorder(calls) }),
      (api) => api.setJointMotorPosition(3, 0.5, 4, 2),
      [3, 0.5, 4, 2],
    ],
    [
      "setJointEnabled",
      "physics3d_set_joint_enabled",
      (calls) => ({ physics3d_set_joint_enabled: recorder(calls) }),
      (api) => api.setJointEnabled(3, false),
      [3, false],
    ],
  ];

  it.each(commandRows)(
    "%s throws a TypeError naming %s instead of doing nothing",
    (_method, exportName, present, command, expectedArgs) => {
      const calls: unknown[][] = [];
      command(createJointMethods(makeContext(present(calls)).ctx));
      expect(calls).toEqual([expectedArgs]);

      const err = caught(() => command(createJointMethods(makeContext({}).ctx)));
      expectNamedTypeError(err, exportName);
    },
  );
});

describe("a bridge that lacks a spatial query export", () => {
  it("castRay throws a TypeError naming physics3d_cast_ray instead of answering a miss", () => {
    const hit = Float32Array.of(1, SLOT_A, 2.5, 0, 1, 0, 1, 2, 3);
    const present = makeContext({ physics3d_cast_ray: () => hit });
    expect(createSpatialQueryMethods(present.ctx).castRay(ORIGIN, DOWN, 10)).toEqual({
      entity: ENTITY_A,
      distance: 2.5,
      normal: { x: 0, y: 1, z: 0 },
      point: { x: 1, y: 2, z: 3 },
    });

    const err = caught(() =>
      createSpatialQueryMethods(makeContext({}).ctx).castRay(ORIGIN, DOWN, 10),
    );
    expectNamedTypeError(err, "physics3d_cast_ray");
  });

  it("castShape throws a TypeError naming physics3d_cast_shape instead of answering a miss", () => {
    const hit = Float32Array.of(1, SLOT_A, 2.5, 0, 1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9);
    const present = makeContext({ physics3d_cast_shape: () => hit });
    const found = createSpatialQueryMethods(present.ctx).castShape(
      ORIGIN,
      IDENTITY,
      DOWN,
      BALL,
      10,
    );
    expect(found?.entity).toBe(ENTITY_A);
    expect(found?.witnessB).toEqual({ x: 7, y: 8, z: 9 });

    const err = caught(() =>
      createSpatialQueryMethods(makeContext({}).ctx).castShape(ORIGIN, IDENTITY, DOWN, BALL, 10),
    );
    expectNamedTypeError(err, "physics3d_cast_shape");
  });

  it("projectPoint throws a TypeError naming physics3d_project_point instead of answering a miss", () => {
    const hit = Float32Array.of(1, SLOT_A, 1, 2, 3, 1);
    const present = makeContext({ physics3d_project_point: () => hit });
    expect(createSpatialQueryMethods(present.ctx).projectPoint(ORIGIN)).toEqual({
      entity: ENTITY_A,
      point: { x: 1, y: 2, z: 3 },
      isInside: true,
    });

    const err = caught(() => createSpatialQueryMethods(makeContext({}).ctx).projectPoint(ORIGIN));
    expectNamedTypeError(err, "physics3d_project_point");
  });
});

describe("a bridge that lacks a pathfinding export", () => {
  const grid = new Uint8Array(8);
  const options = { grid, width: 2, height: 2, depth: 2, cellSize: 1 };
  const FROM = { x: 0, y: 0, z: 0 };
  const TO = { x: 1, y: 0, z: 0 };

  it("initNavGrid3D throws a TypeError naming physics3d_init_navgrid_3d instead of keeping no grid", () => {
    const seen: Uint8Array[] = [];
    const present = makeContext({
      physics3d_init_navgrid_3d: (cells) => {
        seen.push(cells);
      },
    });
    createPathfindingMethods(present.ctx).initNavGrid3D(options);
    expect(seen).toEqual([grid]);

    const err = caught(() => createPathfindingMethods(makeContext({}).ctx).initNavGrid3D(options));
    expectNamedTypeError(err, "physics3d_init_navgrid_3d");
  });

  /** Both path exports present: a two-waypoint path read from linear memory at byte 16. */
  function expectPresentPath(): void {
    const present = makeContext({
      physics3d_find_path_3d: () => 2,
      physics3d_get_path_buffer_ptr_3d: () => 16,
    });
    new Float32Array(present.memory.buffer, 16, 6).set([0, 0, 0, 1, 0, 0]);
    expect(createPathfindingMethods(present.ctx).findPath3D(FROM, TO)).toEqual([
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
    ]);
  }

  it("findPath3D throws a TypeError naming physics3d_find_path_3d instead of answering an empty path", () => {
    expectPresentPath();

    const absent = makeContext({ physics3d_get_path_buffer_ptr_3d: () => 16 });
    const err = caught(() => createPathfindingMethods(absent.ctx).findPath3D(FROM, TO));
    expectNamedTypeError(err, "physics3d_find_path_3d");
  });

  it("findPath3D throws a TypeError naming physics3d_get_path_buffer_ptr_3d when the path has waypoints", () => {
    expectPresentPath();

    const absent = makeContext({ physics3d_find_path_3d: () => 2 });
    const err = caught(() => createPathfindingMethods(absent.ctx).findPath3D(FROM, TO));
    expectNamedTypeError(err, "physics3d_get_path_buffer_ptr_3d");
  });
});
