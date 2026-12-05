/**
 * Tests for @gwenjs/physics2d — systems.ts
 *
 * Strategy: mock the engine and Physics2D API entirely so tests run in Node.js
 * without a real WASM module. The live-query integration is verified by
 * controlling what `engine.createLiveQuery` returns on each call.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { GwenError } from "@gwenjs/schema";
import type { Mock } from "vitest";
import { defineComponent, Types, type EntityId } from "@gwenjs/core";
import { createEngine } from "@gwenjs/core/node";
import type { ComponentDef } from "@gwenjs/core/system";
import {
  createPhysicsKinematicSyncSystem,
  createPlatformerGroundedSystem,
  SENSOR_ID_FOOT,
} from "../src/systems";
import type {
  PhysicsKinematicSyncSystemOptions,
  PlatformerGroundedSystemOptions,
} from "../src/systems";
import { Physics2DPlugin } from "../src/index.js";
import type { BodyKind, Physics2DAPI, SensorState } from "../src/types";

// ─── Mock factories ───────────────────────────────────────────────────────────

type MockedMember = "setKinematicPosition" | "getSensorState" | "updateSensorState";

/** Creates a minimal Physics2DAPI mock. `getBodyKind` is a plain function: every body is kinematic. */
function makePhysicsMock(): Pick<Physics2DAPI, MockedMember | "getBodyKind"> &
  Record<MockedMember, Mock> {
  return {
    setKinematicPosition: vi.fn(),
    getBodyKind: (_id: EntityId): BodyKind | undefined => "kinematic",
    getSensorState: vi.fn(
      (_id: EntityId, _colliderId: number): SensorState => ({
        contactCount: 0,
        isActive: false,
      }),
    ),
    updateSensorState: vi.fn(),
  };
}

/**
 * Creates a minimal engine mock that simulates `engine.inject` and
 * `engine.createLiveQuery`. The live query is backed by an in-memory array
 * that can be swapped between test steps.
 */
function makeEngineMock(physicsMock: ReturnType<typeof makePhysicsMock>) {
  /**
   * The current set of entity accessors the live query will yield.
   * Tests manipulate this array directly to simulate add/remove.
   */
  const entityAccessors: Array<{
    id: EntityId;
    get: Mock;
  }> = [];

  const hookMap = new Map<string, (dt: number) => void>();

  const engine = {
    inject: vi.fn((_key: string) => physicsMock),
    hooks: {
      hook(name: string, callback: (dt: number) => void): () => void {
        hookMap.set(name, callback);
        return () => {
          if (hookMap.get(name) === callback) hookMap.delete(name);
        };
      },
    },
    createLiveQuery: vi.fn(() => ({
      [Symbol.iterator]() {
        // Re-read the array on every iteration to simulate a live query.
        let index = 0;
        return {
          next() {
            if (index < entityAccessors.length) {
              return { done: false as const, value: entityAccessors[index++]! };
            }
            return { done: true as const, value: undefined };
          },
        };
      },
    })),
    /** Test helper — add an entity to the live query results. */
    _addEntity(id: EntityId, position: { x: number; y: number } | null) {
      entityAccessors.push({
        id,
        get: vi.fn(() => position),
      });
    },
    /** Test helper — remove an entity from the live query results by ID. */
    _removeEntity(id: EntityId) {
      const idx = entityAccessors.findIndex((e) => e.id === id);
      if (idx !== -1) entityAccessors.splice(idx, 1);
    },
    /** Test helper — update the position returned for an existing entity. */
    _setPosition(id: EntityId, position: { x: number; y: number } | null) {
      const accessor = entityAccessors.find((e) => e.id === id);
      if (accessor) accessor.get.mockReturnValue(position);
    },
  };

  return { engine, entityAccessors, hookMap };
}

// ─── Physics2DKinematicSyncSystem — live query integration ────────────────────

describe("Physics2DKinematicSyncSystem", () => {
  const position = { name: "position" } as ComponentDef;
  describe("live query integration", () => {
    it("only iterates entities with both required components", () => {
      const physics = makePhysicsMock();
      const { engine, hookMap } = makeEngineMock(physics);

      // One entity with a valid position, one with null (missing component).
      engine._addEntity(1n as EntityId, { x: 100, y: 200 });
      engine._addEntity(2n as EntityId, null);

      const system = createPhysicsKinematicSyncSystem({ positionComponent: position });
      system.setup(engine as Parameters<typeof system.setup>[0]);
      hookMap.get("engine:before-update")?.(0);

      // Only entity 1 has a valid Vec2 position — entity 2 returns null.
      expect(physics.setKinematicPosition).toHaveBeenCalledTimes(1);
      expect(physics.setKinematicPosition).toHaveBeenCalledWith(1n as EntityId, 100, 200);
    });

    it("picks up newly added entities on the next frame", () => {
      const physics = makePhysicsMock();
      const { engine, hookMap } = makeEngineMock(physics);

      engine._addEntity(10n as EntityId, { x: 50, y: 50 });

      const system = createPhysicsKinematicSyncSystem({ positionComponent: position });
      system.setup(engine as Parameters<typeof system.setup>[0]);

      // Frame 1 — only entity 10.
      hookMap.get("engine:before-update")?.(0);
      expect(physics.setKinematicPosition).toHaveBeenCalledTimes(1);

      vi.clearAllMocks();

      // Add a second entity and advance one more frame.
      engine._addEntity(20n as EntityId, { x: 150, y: 75 });
      hookMap.get("engine:before-update")?.(0);

      expect(physics.setKinematicPosition).toHaveBeenCalledTimes(2);
      expect(physics.setKinematicPosition).toHaveBeenCalledWith(10n as EntityId, 50, 50);
      expect(physics.setKinematicPosition).toHaveBeenCalledWith(20n as EntityId, 150, 75);
    });

    it("drops removed entities from the query on the next frame", () => {
      const physics = makePhysicsMock();
      const { engine, hookMap } = makeEngineMock(physics);

      engine._addEntity(5n as EntityId, { x: 10, y: 20 });
      engine._addEntity(6n as EntityId, { x: 30, y: 40 });

      const system = createPhysicsKinematicSyncSystem({ positionComponent: position });
      system.setup(engine as Parameters<typeof system.setup>[0]);

      // Frame 1 — both entities synced.
      hookMap.get("engine:before-update")?.(0);
      expect(physics.setKinematicPosition).toHaveBeenCalledTimes(2);

      vi.clearAllMocks();

      // Remove entity 5; only entity 6 should be synced next frame.
      engine._removeEntity(5n as EntityId);
      hookMap.get("engine:before-update")?.(0);

      expect(physics.setKinematicPosition).toHaveBeenCalledTimes(1);
      expect(physics.setKinematicPosition).toHaveBeenCalledWith(6n as EntityId, 30, 40);
    });

    it("skips an entity whose getBodyKind is not kinematic and still syncs the next one", async () => {
      const Position2D = defineComponent({
        name: "SystemsTestPosition",
        schema: { x: Types.f32, y: Types.f32 },
        defaults: { x: 0, y: 0 },
      });
      const engine = await createEngine({ variant: "physics2d", maxEntities: 8 });
      try {
        await engine.use(Physics2DPlugin());
        const first = engine.createEntity();
        const second = engine.createEntity();
        const bodyless = engine.createEntity();
        engine.addComponent(first, Position2D, { x: 10, y: 20 });
        engine.addComponent(second, Position2D, { x: 30, y: 40 });
        engine.addComponent(bodyless, Position2D, { x: 50, y: 60 });
        const asked: EntityId[] = [];
        const synced: [EntityId, number, number][] = [];
        const kinds = new Map<EntityId, BodyKind>([
          [first, "dynamic"],
          [second, "kinematic"],
        ]);
        // Physics2DPlugin registered no check for this service: the system asks its getBodyKind.
        engine.provide("physics2d", {
          ...engine.inject("physics2d"),
          getBodyKind: (id: EntityId): BodyKind | undefined => {
            asked.push(id);
            return kinds.get(id);
          },
          setKinematicPosition: (id: EntityId, x: number, y: number): void => {
            synced.push([id, x, y]);
          },
        });
        await engine.use(createPhysicsKinematicSyncSystem({ positionComponent: Position2D }));
        await engine.advance(1 / 60);

        expect(synced).toEqual([[second, 30, 40]]);
        expect(asked).toEqual(expect.arrayContaining([first, second, bodyless]));
      } finally {
        await engine.stop();
      }
    });
  });

  // ─── Options & defaults ─────────────────────────────────────────────────────

  describe("options", () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it("writes the Position value as it is, in world units", () => {
      const physics = makePhysicsMock();
      const { engine, hookMap } = makeEngineMock(physics);
      engine._addEntity(1n as EntityId, { x: 100, y: 200 });

      const system = createPhysicsKinematicSyncSystem({ positionComponent: position });
      system.setup(engine as Parameters<typeof system.setup>[0]);
      hookMap.get("engine:before-update")?.(0);

      expect(physics.setKinematicPosition).toHaveBeenCalledWith(1n as EntityId, 100, 200);
    });

    it("refuses a pixelsPerMeter option with PHYSICS2D:INVALID_OPTION", () => {
      let caught: unknown;
      try {
        createPhysicsKinematicSyncSystem({
          ...JSON.parse('{"pixelsPerMeter":100}'),
          positionComponent: position,
        });
      } catch (error: unknown) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GwenError);
      expect(caught instanceof GwenError ? caught.code : undefined).toBe(
        "PHYSICS2D:INVALID_OPTION",
      );
      expect(caught instanceof Error ? caught.message : "").toContain(
        "pixelsPerMeter is set on Physics2DPlugin, not here.",
      );
    });

    it("does not query a component by the string name position", () => {
      expect(() => createPhysicsKinematicSyncSystem()).toThrow(GwenError);
    });

    it("passes the configured position component to createLiveQuery", () => {
      const physics = makePhysicsMock();
      const { engine } = makeEngineMock(physics);

      const transform2d = { name: "transform2d" } as ComponentDef;
      const opts: PhysicsKinematicSyncSystemOptions = { positionComponent: transform2d };
      const system = createPhysicsKinematicSyncSystem(opts);
      system.setup(engine as Parameters<typeof system.setup>[0]);

      expect(engine.createLiveQuery).toHaveBeenCalledWith([transform2d]);
    });
  });

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  describe("lifecycle", () => {
    it("does not sync when engine:before-update fires before setup", () => {
      const physics = makePhysicsMock();
      const { hookMap } = makeEngineMock(physics);
      const system = createPhysicsKinematicSyncSystem({ positionComponent: position });
      // The hook is not registered until setup.
      hookMap.get("engine:before-update")?.(0);
      expect(system.name).toBe("PhysicsKinematicSyncSystem");
      expect(physics.setKinematicPosition).not.toHaveBeenCalled();
    });

    it("stops syncing after teardown", () => {
      const physics = makePhysicsMock();
      const { engine, hookMap } = makeEngineMock(physics);
      engine._addEntity(1n as EntityId, { x: 10, y: 20 });

      const system = createPhysicsKinematicSyncSystem({ positionComponent: position });
      system.setup(engine as Parameters<typeof system.setup>[0]);
      system.teardown();
      hookMap.get("engine:before-update")?.(0);

      expect(physics.setKinematicPosition).not.toHaveBeenCalled();
    });

    it('has the plugin name "PhysicsKinematicSyncSystem"', () => {
      const system = createPhysicsKinematicSyncSystem({ positionComponent: position });
      expect(system.name).toBe("PhysicsKinematicSyncSystem");
    });
  });
});

// ─── SENSOR_ID_FOOT constant ──────────────────────────────────────────────────

describe("SENSOR_ID_FOOT", () => {
  it("equals 0xf007", () => {
    expect(SENSOR_ID_FOOT).toBe(0xf007);
  });
});

// ─── createPlatformerGroundedSystem ──────────────────────────────────────────

describe("createPlatformerGroundedSystem", () => {
  let physics: ReturnType<typeof makePhysicsMock>;

  beforeEach(() => {
    physics = makePhysicsMock();
    vi.clearAllMocks();
  });

  it("isGrounded returns true when the foot sensor is active", () => {
    (physics.getSensorState as Mock).mockReturnValue({
      contactCount: 1,
      isActive: true,
    } satisfies SensorState);

    const grounded = createPlatformerGroundedSystem({
      physics: physics as unknown as Physics2DAPI,
    });
    expect(grounded.isGrounded(1n as EntityId)).toBe(true);
  });

  it("isGrounded returns false when the foot sensor is inactive", () => {
    (physics.getSensorState as Mock).mockReturnValue({
      contactCount: 0,
      isActive: false,
    } satisfies SensorState);

    const grounded = createPlatformerGroundedSystem({
      physics: physics as unknown as Physics2DAPI,
    });
    expect(grounded.isGrounded(1n as EntityId)).toBe(false);
  });

  it("getSensorState returns the full sensor state object", () => {
    const state: SensorState = { contactCount: 3, isActive: true };
    (physics.getSensorState as Mock).mockReturnValue(state);

    const grounded = createPlatformerGroundedSystem({
      physics: physics as unknown as Physics2DAPI,
    });
    expect(grounded.getSensorState(1n as EntityId)).toStrictEqual(state);
  });

  it("uses the default SENSOR_ID_FOOT when no sensorId is supplied", () => {
    const grounded = createPlatformerGroundedSystem({
      physics: physics as unknown as Physics2DAPI,
    });
    grounded.isGrounded(2n as EntityId);

    expect(physics.getSensorState).toHaveBeenCalledWith(2n as EntityId, SENSOR_ID_FOOT);
  });

  it("uses a custom sensorId when one is provided", () => {
    const customId = 0xbeef;
    const opts: PlatformerGroundedSystemOptions = { sensorId: customId };
    const grounded = createPlatformerGroundedSystem({
      ...opts,
      physics: physics as unknown as Physics2DAPI,
    });
    grounded.isGrounded(3n as EntityId);

    expect(physics.getSensorState).toHaveBeenCalledWith(3n as EntityId, customId);
  });
});
