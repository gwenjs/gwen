import { describe, expect, it } from "vitest";

import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent } from "#gwen/core";
import { createRealEngine } from "@gwenjs/core/testing";
import "@gwenjs/physics3d";
import { Physics3DPlugin } from "@gwenjs/physics3d";
import { createPhysicsKinematicSyncSystem as createKinematicSync3D } from "@gwenjs/physics3d";
import type { Physics3DAPI, Physics3DBodyState, Physics3DColliderOptions } from "@gwenjs/physics3d";
import type { Physics2DAPI } from "@gwenjs/physics2d";
import "@gwenjs/physics2d";
import { Physics2DPlugin } from "@gwenjs/physics2d";
import { createPhysicsKinematicSyncSystem as createKinematicSync2D } from "@gwenjs/physics2d";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
    physics3d: Physics3DAPI;
  }
}

const OVERLAP_BOX: Physics3DColliderOptions = {
  shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
  colliderId: 0,
};

const Transform3D = defineComponent({
  name: "transform3d",
  schema: { x: Types.f32, y: Types.f32, z: Types.f32 },
});

const Position2D = defineComponent({
  name: "position",
  schema: { x: Types.f32, y: Types.f32 },
});

function requireState(state: Physics3DBodyState | undefined): Physics3DBodyState {
  if (state === undefined) {
    throw new Error("expected a physics3d body state");
  }
  return state;
}

describe("P0 physics loop", () => {
  it("D1 physics3d steps: a dynamic body falls during engine frames", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 64,
    });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: -10, z: 0 } }));
      const physics = engine.inject("physics3d");
      const body = engine.createEntity();
      const startY = 5;
      physics.createBody(body, {
        kind: "dynamic",
        initialPosition: { x: 0, y: startY, z: 0 },
        initialLinearVelocity: { x: 0, y: 0, z: 0 },
      });

      await advance(10, 1 / 60);

      expect(requireState(physics.getBodyState(body)).position.y).toBeLessThan(startY);
    } finally {
      await handle.dispose();
    }
  });

  it("D1 collision: overlapping bodies notify the prefab callback", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 64,
    });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
      let hits = 0;
      const left = engine.createEntity();
      const right = engine.createEntity();
      instantiate(engine, left, {
        body: {
          kind: "dynamic",
          initialPosition: { x: 0, y: 0, z: 0 },
          colliders: [OVERLAP_BOX],
        },
        onCollision: () => {
          hits += 1;
        },
      });
      instantiate(engine, right, {
        body: {
          kind: "dynamic",
          initialPosition: { x: 0.2, y: 0, z: 0 },
          colliders: [OVERLAP_BOX],
        },
      });
      const physics = engine.inject("physics3d");
      expect(physics.hasBody(left)).toBe(true);
      expect(physics.hasBody(right)).toBe(true);

      await advance(10, 1 / 60);

      expect(hits).toBeGreaterThan(0);
    } finally {
      await handle.dispose();
    }
  });

  it("reads a collision after WASM memory grows", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 64,
    });
    try {
      const { engine, bridge, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
      let hits = 0;
      const left = engine.createEntity();
      const right = engine.createEntity();
      instantiate(engine, left, {
        body: {
          kind: "dynamic",
          initialPosition: { x: 0, y: 0, z: 0 },
          colliders: [OVERLAP_BOX],
        },
        onCollision: () => {
          hits += 1;
        },
      });
      instantiate(engine, right, {
        body: {
          kind: "dynamic",
          initialPosition: { x: 0.2, y: 0, z: 0 },
          colliders: [OVERLAP_BOX],
        },
      });
      await advance(5, 1 / 60);
      expect(hits).toBeGreaterThan(0);

      const memory = bridge.getLinearMemory();
      if (memory === null) throw new Error("physics3d wasm did not export memory");
      const epochBefore = engine.memory.epoch;
      memory.grow(1);

      const hitsBeforeGrow = hits;
      const againLeft = engine.createEntity();
      const againRight = engine.createEntity();
      instantiate(engine, againLeft, {
        body: {
          kind: "dynamic",
          initialPosition: { x: 5, y: 0, z: 0 },
          colliders: [OVERLAP_BOX],
        },
        onCollision: () => {
          hits += 1;
        },
      });
      instantiate(engine, againRight, {
        body: {
          kind: "dynamic",
          initialPosition: { x: 5.2, y: 0, z: 0 },
          colliders: [OVERLAP_BOX],
        },
      });
      await advance(5, 1 / 60);

      expect(hits).toBeGreaterThan(hitsBeforeGrow);
      expect(engine.memory.epoch).toBeGreaterThan(epochBefore);
      expect(engine.state).not.toBe("faulted");
    } finally {
      await handle.dispose();
    }
    expect(handle.engine.state).toBe("stopped");
  });

  it("moves a character controller after a first read and then WASM memory grows", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 64,
    });
    const { engine, bridge } = handle;
    try {
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: -10, z: 0 } }));
      const physics = engine.inject("physics3d");
      const body = engine.createEntity();
      physics.createBody(body, {
        kind: "kinematic",
        initialPosition: { x: 0, y: 1, z: 0 },
      });
      const cc = physics.addCharacterController(body);
      cc.move({ x: 0, y: 0, z: 0 }, 1 / 60);
      expect(cc.isGrounded).toBe(false);

      const memory = bridge.getLinearMemory();
      if (memory === null) throw new Error("physics3d wasm did not export memory");
      memory.grow(1);
      cc.move({ x: 0, y: 0, z: 0 }, 1 / 60);
      // A detached Float32Array reads as undefined, and undefined !== 0 looks grounded.
      expect(cc.isGrounded).toBe(false);
      expect(cc.groundNormal).toBeNull();
      expect(engine.state).not.toBe("faulted");
    } finally {
      await handle.dispose();
    }
  });

  it("reads a physics2d collision after a first read and then WASM memory grows", async () => {
    const handle = await createRealEngine({
      variant: "physics2d",
      maxEntities: 64,
    });
    const { engine, bridge, advance } = handle;
    try {
      await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
      const physics = engine.inject("physics2d");
      let hits = 0;
      engine.hooks.hook("physics:collision", () => {
        hits += 1;
      });
      const left = engine.createEntity();
      const right = engine.createEntity();
      physics.addRigidBody(left, "dynamic", 0, 0);
      physics.addRigidBody(right, "dynamic", 0.2, 0);
      physics.addBoxCollider(left, 0.5, 0.5);
      physics.addBoxCollider(right, 0.5, 0.5);

      await advance(5, 1 / 60);
      expect(hits).toBeGreaterThan(0);

      const memory = bridge.getLinearMemory();
      if (memory === null) throw new Error("physics2d wasm did not export memory");
      const epochBefore = engine.memory.epoch;
      memory.grow(1);
      const hitsBeforeGrow = hits;
      const againLeft = engine.createEntity();
      const againRight = engine.createEntity();
      physics.addRigidBody(againLeft, "dynamic", 5, 0);
      physics.addRigidBody(againRight, "dynamic", 5.2, 0);
      physics.addBoxCollider(againLeft, 0.5, 0.5);
      physics.addBoxCollider(againRight, 0.5, 0.5);
      await advance(5, 1 / 60);

      expect(hits).toBeGreaterThan(hitsBeforeGrow);
      expect(engine.memory.epoch).toBeGreaterThan(epochBefore);
      expect(engine.state).not.toBe("faulted");
    } finally {
      await handle.dispose();
    }
  });

  it("D2 kinematic sync 3D: an ECS move reaches the kinematic body", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 64,
    });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
      await engine.use(createKinematicSync3D({ positionComponent: Transform3D })());
      const physics = engine.inject("physics3d");
      const body = engine.createEntity();
      engine.addComponent(body, Transform3D, { x: 0, y: 0, z: 0 });
      physics.createBody(body, {
        kind: "kinematic",
        initialPosition: { x: 0, y: 0, z: 0 },
      });
      engine.addComponent(body, Transform3D, { x: 4, y: 0, z: 0 });

      await advance(2, 1 / 60);

      expect(requireState(physics.getBodyState(body)).position.x).toBeCloseTo(4, 3);
    } finally {
      await handle.dispose();
    }
  });

  it("D2 kinematic sync 2D: an ECS move reaches the kinematic body", async () => {
    const handle = await createRealEngine({
      variant: "physics2d",
      maxEntities: 64,
    });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics2DPlugin({ pixelsPerMeter: 1, gravity: { x: 0, y: 0 } }));
      await engine.use(createKinematicSync2D({ positionComponent: Position2D }));
      const physics = engine.inject("physics2d");
      const body = engine.createEntity();
      engine.addComponent(body, Position2D, { x: 0, y: 0 });
      physics.addRigidBody(body, "kinematic", 0, 0);
      engine.addComponent(body, Position2D, { x: 4, y: 0 });

      await advance(2, 1 / 60);

      const position = physics.getPosition(body);
      if (position === null) {
        throw new Error("expected a physics2d body position");
      }
      expect(position.x).toBeCloseTo(4, 3);
    } finally {
      await handle.dispose();
    }
  });

  it("default debug omits phase timing and a body still falls", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 64,
    });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: -10, z: 0 } }));
      const physics = engine.inject("physics3d");
      const body = engine.createEntity();
      const startY = 5;
      physics.createBody(body, {
        kind: "dynamic",
        initialPosition: { x: 0, y: startY, z: 0 },
        initialLinearVelocity: { x: 0, y: 0, z: 0 },
      });

      await advance(10, 1 / 60);

      expect(requireState(physics.getBodyState(body)).position.y).toBeLessThan(startY);
      expect("phaseMs" in engine.getStats()).toBe(false);
      expect("overBudget" in engine.getStats()).toBe(false);
    } finally {
      await handle.dispose();
    }
  });

  it("debug: true keeps the same fall and the same hits, and times the frame only in dev", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 64,
      debug: true,
    });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: -10, z: 0 } }));
      const physics = engine.inject("physics3d");
      const body = engine.createEntity();
      physics.createBody(body, {
        kind: "dynamic",
        initialPosition: { x: 0, y: 5, z: 0 },
        initialLinearVelocity: { x: 0, y: 0, z: 0 },
      });
      let hits = 0;
      const left = engine.createEntity();
      const right = engine.createEntity();
      instantiate(engine, left, {
        body: {
          kind: "dynamic",
          initialPosition: { x: 0, y: 0, z: 0 },
          colliders: [OVERLAP_BOX],
        },
        onCollision: () => {
          hits += 1;
        },
      });
      instantiate(engine, right, {
        body: {
          kind: "dynamic",
          initialPosition: { x: 0.2, y: 0, z: 0 },
          colliders: [OVERLAP_BOX],
        },
      });

      await advance(10, 1 / 60);

      const position = requireState(physics.getBodyState(body)).position;
      expect(position.x).toBe(0);
      expect(position.z).toBe(0);
      expect(position.y).toBeCloseTo(4.857639312744141, 5);
      expect(hits).toBe(1);
      const stats = engine.getStats();
      if (__GWEN_DEV__) {
        expect(Object.keys(stats.phaseMs ?? {}).sort()).toEqual([
          "afterTick",
          "plugins",
          "render",
          "tick",
          "total",
          "update",
          "wasm",
        ]);
      } else {
        expect("phaseMs" in stats).toBe(false);
        expect("overBudget" in stats).toBe(false);
      }
    } finally {
      await handle.dispose();
    }
  });

  it("2D sync system before Physics2DPlugin rejects CORE:PLUGIN_DEPENDENCY_MISSING", async () => {
    const handle = await createRealEngine({
      variant: "physics2d",
      maxEntities: 64,
    });
    try {
      const sync = createKinematicSync2D({ positionComponent: Position2D });
      await expect(handle.engine.use(sync)).rejects.toMatchObject({
        code: "CORE:PLUGIN_DEPENDENCY_MISSING",
        missing: [{ kind: "service", name: "physics2d" }],
      });
    } finally {
      await handle.dispose();
    }
  });

  it("3D sync system before Physics3DPlugin rejects CORE:PLUGIN_DEPENDENCY_MISSING", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 64,
    });
    try {
      const sync = createKinematicSync3D({ positionComponent: Transform3D })();
      await expect(handle.engine.use(sync)).rejects.toMatchObject({
        code: "CORE:PLUGIN_DEPENDENCY_MISSING",
        missing: [{ kind: "service", name: "physics3d" }],
      });
    } finally {
      await handle.dispose();
    }
  });

  it("unuse of Physics2DPlugin with the sync system installed rejects CORE:PLUGIN_IN_USE and the body still steps", async () => {
    const handle = await createRealEngine({
      variant: "physics2d",
      maxEntities: 64,
    });
    try {
      const { engine, advance } = handle;
      const physicsPlugin = Physics2DPlugin();
      const sync = createKinematicSync2D({ positionComponent: Position2D });
      await engine.use(physicsPlugin);
      await engine.use(sync);
      await expect(engine.unuse(physicsPlugin.name)).rejects.toMatchObject({
        code: "CORE:PLUGIN_IN_USE",
        dependents: [sync.name],
      });
      const physics = engine.inject("physics2d");
      const entity = engine.createEntity();
      physics.addRigidBody(entity, "dynamic", 0, 5);
      await advance(10, 1 / 60);
      const position = physics.getPosition(entity);
      expect(position).not.toBeNull();
      if (position === null) return;
      expect(position.y).not.toBe(5);
    } finally {
      await handle.dispose();
    }
  });

  it("stats: timeScale 0.5 reports the real frame rate, entities, and wasm bytes", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 64,
    });
    try {
      const { engine, advance, bridge } = handle;
      engine.timeScale = 0.5;
      engine.createEntity();
      await advance(1, 1 / 60);

      const stats = engine.getStats();
      const memory = bridge.getLinearMemory();
      if (memory === null) throw new Error("physics3d wasm did not export memory");
      expect(stats.fps).toBeCloseTo(60, 5);
      expect(stats.rawFrameTime).toBeCloseTo(1 / 60, 5);
      expect(stats.rawFrameTime).toBe(engine.rawFrameTime);
      expect(stats.deltaTime).toBeCloseTo((1 / 60) * 0.5, 5);
      expect(stats.entityCount).toBe(1);
      expect(stats.wasmMemoryBytes).toBe(memory.buffer.byteLength);
      expect(stats.wasmMemoryBytes).toBeGreaterThan(0);
      expect("phaseMs" in stats).toBe(false);
      expect("overBudget" in stats).toBe(false);
    } finally {
      await handle.dispose();
    }
  });
});

/** Build the body with the physics3d service; `onCollision` hears its `physics:collision` contacts. */
function instantiate(
  engine: Awaited<ReturnType<typeof createRealEngine>>["engine"],
  entityId: EntityId,
  physics3d: {
    readonly body: {
      readonly kind: "dynamic";
      readonly initialPosition: { readonly x: number; readonly y: number; readonly z: number };
      readonly colliders: Physics3DColliderOptions[];
    };
    readonly onCollision?: () => void;
  },
): void {
  engine.inject("physics3d").createBody(entityId, physics3d.body);
  const onCollision = physics3d.onCollision;
  if (onCollision === undefined) return;
  engine.hooks.hook("physics:collision", (contacts) => {
    for (const { entityA, entityB } of contacts) {
      if (entityA === entityId || entityB === entityId) onCollision();
    }
  });
}
