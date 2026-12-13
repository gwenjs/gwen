/**
 * Tests for @gwenjs/physics2d — systems.ts
 *
 * Strategy: the kinematic sync runs on a real `physics2d` engine and each case reads the body
 * position back from the service. The platformer helper runs on a mocked service.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { GwenError } from "@gwenjs/schema";
import type { Mock } from "vitest";
import type { ComponentSchema, EntityId } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import { defineComponent } from "#gwen/core";
import { Types } from "@gwenjs/schema";
import { createEngine } from "@gwenjs/core/node";
import type { ComponentDef } from "@gwenjs/schema";
import {
  createPhysicsKinematicSyncSystem,
  createPlatformerGroundedSystem,
  SENSOR_ID_FOOT,
} from "../src/systems";
import type { PlatformerGroundedSystemOptions } from "../src/systems";
import { Physics2DPlugin } from "../src/index.js";
import type { BodyKind, Physics2DAPI, SensorState } from "../src/types/index";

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

// ─── Physics2DKinematicSyncSystem — chunk query on a real engine ────────────────────

const STEP = 1 / 60;
const Position2D = defineComponent({
  name: "SystemsTestPosition",
  schema: { x: Types.f32, y: Types.f32 },
});

/** Runs `run` on a real physics2d engine that has the sync system on `def`, then stops it. */
async function withSyncWorld(
  def: ComponentDef,
  run: (engine: GwenEngine) => Promise<void>,
): Promise<void> {
  const engine = await createEngine({ variant: "physics2d", maxEntities: 8 });
  try {
    await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
    await engine.use(createPhysicsKinematicSyncSystem({ positionComponent: def }));
    const errors: string[] = [];
    engine.errors.on((event) => {
      if (event.level === "error" || event.level === "fatal") errors.push(event.code);
    });
    await run(engine);
    expect(errors).toEqual([]);
  } finally {
    await engine.stop();
  }
}

function kinematic(engine: GwenEngine, x: number, y: number): EntityId {
  const id = engine.createEntity();
  engine.inject("physics2d").addRigidBody(id, "kinematic", x, y);
  return id;
}

function bodyAt(engine: GwenEngine, id: EntityId): [number, number] {
  const pose = engine.inject("physics2d").getPosition(id);
  return [pose?.x ?? Number.NaN, pose?.y ?? Number.NaN];
}

describe("Physics2DKinematicSyncSystem", () => {
  const position = { name: "position" } as ComponentDef;
  describe("chunk query integration", () => {
    async function syncsBody(
      label: string,
      schema: ComponentSchema,
      data: Record<string, unknown>,
      expected: [number, number],
    ): Promise<void> {
      const def = defineComponent({ name: `SystemsTest ${label}`, schema, defaults: data });
      await withSyncWorld(def, async (engine) => {
        const id = kinematic(engine, 3, 4);
        const bare = kinematic(engine, 5, 6);
        engine.addComponent(id, def, data);
        await engine.advance(STEP);
        await engine.advance(STEP);
        expect(bodyAt(engine, id)).toEqual(expected);
        expect(bodyAt(engine, bare)).toEqual([5, 6]);
      });
    }

    it.each<[string, ComponentSchema, Record<string, unknown>, [number, number]]>([
      ["f64 x and i32 y", { x: Types.f64, y: Types.i32 }, { x: 1.5, y: -7 }, [1.5, -7]],
      ["f32 x and u32 y", { x: Types.f32, y: Types.u32 }, { x: 2, y: 7 }, [2, 7]],
    ])(
      "moves a kinematic body from a position component with %s",
      async (label, schema, data, expected) => {
        await syncsBody(label, schema, data, expected);
      },
    );

    it.each<[string, ComponentSchema, Record<string, unknown>, [number, number]]>([
      ["a string x", { x: Types.string, y: Types.f32 }, { x: "s", y: 9 }, [3, 4]],
      ["a bool x", { x: Types.bool, y: Types.f32 }, { x: true, y: 9 }, [3, 4]],
      ["an i64 y", { x: Types.f32, y: Types.i64 }, { x: 9, y: 9n }, [3, 4]],
      ["no y", { x: Types.f32 }, { x: 9 }, [3, 4]],
    ])(
      "leaves the kinematic body in place for a position component with %s",
      async (label, schema, data, expected) => {
        await syncsBody(label, schema, data, expected);
      },
    );

    it("keeps one world per engine when two engines share the position component", async () => {
      await withSyncWorld(Position2D, async (left) => {
        await withSyncWorld(Position2D, async (right) => {
          const onLeft = kinematic(left, 0, 0);
          const onRight = kinematic(right, 0, 0);
          left.addComponent(onLeft, Position2D, { x: 11, y: 12 });
          right.addComponent(onRight, Position2D, { x: 21, y: 22 });
          for (const engine of [left, right]) await engine.advance(STEP);
          for (const engine of [left, right]) await engine.advance(STEP);
          expect([bodyAt(left, onLeft), bodyAt(right, onRight)]).toEqual([
            [11, 12],
            [21, 22],
          ]);
        });
      });
    });

    it("skips an entity whose getBodyKind is not kinematic and still syncs the next one", async () => {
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
  });

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  describe("lifecycle", () => {
    it("stops syncing after the plugin is removed", async () => {
      await withSyncWorld(Position2D, async (engine) => {
        const id = kinematic(engine, 0, 0);
        engine.addComponent(id, Position2D, { x: 10, y: 20 });
        await engine.advance(STEP);
        await engine.advance(STEP);
        await engine.unuse("PhysicsKinematicSyncSystem");
        engine.addComponent(id, Position2D, { x: 70, y: 80 });
        await engine.advance(STEP);
        await engine.advance(STEP);
        expect(bodyAt(engine, id)).toEqual([10, 20]);
      });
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
