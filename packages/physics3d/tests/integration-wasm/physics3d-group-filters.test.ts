/**
 * Collision groups on a real physics3d engine.
 * Actors pass the filter through useBoxCollider and useConvexCollider.
 * A filter that excludes produces no contact. One that includes does.
 */
import { describe, expect, it } from "vitest";
import { defineCollisions, onAnyContact, type PhysicsGroup } from "@gwenjs/physics-core";
import { defineActor, definePrefab, useEntityId } from "#gwen/actor";
import { defineComponent, Types, type EntityId } from "#gwen/core";
import { createRealEngine } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useStaticBody } from "../../src/composables/use-static-body";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCompoundCollider } from "../../src/composables/use-compound-collider";
import { useConvexCollider } from "../../src/composables/use-convex-collider";
import { useMeshCollider } from "../../src/composables/use-mesh-collider";
import type { Physics3DAPI } from "../../src/types/api";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const DT = 1 / 60;
const CONTACT_FRAMES = 8;

/** `ghost` touches no other group here. `friend` touches `solid`. */
const Groups = defineCollisions({ solid: ["solid"], ghost: ["ghost"], friend: ["solid"] });

const Marker = defineComponent({
  name: "Physics3dLayersMarker",
  schema: { v: Types.u32 },
});

const Prefab = definePrefab([{ def: Marker, defaults: { v: 1 } }]);

/** What a box filters with. */
interface Filter {
  group?: PhysicsGroup;
}

interface BoxProps extends Filter {
  x: number;
  y: number;
  z: number;
  gravityScale: number;
  dynamic: boolean;
  w: number;
  h: number;
  d: number;
}

const BoxActor = defineActor(Prefab, (props: BoxProps): { id: EntityId } => {
  const id = useEntityId();
  const { x, y, z, gravityScale, dynamic, w, h, d, ...filter } = props;
  if (dynamic) {
    useDynamicBody({ mass: 1, gravityScale, linearDamping: 0, initialPosition: { x, y, z } });
  } else {
    useStaticBody();
  }
  useBoxCollider({ w, h, d, ...filter });
  return { id };
});

/** Eight corners of a box. The hull matches a box of the same half-extent. */
function boxCorners(half: number): Float32Array {
  const h = half;
  return new Float32Array([
    -h,
    -h,
    -h,
    h,
    -h,
    -h,
    h,
    h,
    -h,
    -h,
    h,
    -h,
    -h,
    -h,
    h,
    h,
    -h,
    h,
    h,
    h,
    h,
    -h,
    h,
    h,
  ]);
}

interface ConvexProps {
  x: number;
  group: PhysicsGroup;
}

interface CompoundGroundProps {
  group: PhysicsGroup;
}

const CompoundGroundActor = defineActor(Prefab, (props: CompoundGroundProps): { id: EntityId } => {
  const id = useEntityId();
  useStaticBody();
  useCompoundCollider({
    shapes: [{ type: "box", halfX: 20, halfY: 0.5, halfZ: 20 }],
    group: props.group,
  });
  return { id };
});

/** A flat square 40 m wide at y = 0.5. */
const MeshGroundActor = defineActor(Prefab, (props: CompoundGroundProps): { id: EntityId } => {
  const id = useEntityId();
  useMeshCollider({
    vertices: new Float32Array([-20, 0.5, -20, 20, 0.5, -20, 20, 0.5, 20, -20, 0.5, 20]),
    indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
    group: props.group,
  });
  return { id };
});

const ConvexActor = defineActor(Prefab, (props: ConvexProps): { id: EntityId } => {
  const id = useEntityId();
  useDynamicBody({
    mass: 1,
    gravityScale: 0,
    linearDamping: 0,
    initialPosition: { x: props.x, y: 2, z: 0 },
  });
  useConvexCollider({
    vertices: boxCorners(0.5),
    group: props.group,
  });
  return { id };
});

async function countStarted(
  plugin: ReturnType<typeof Physics3DPlugin>,
  spawn: (engine: Awaited<ReturnType<typeof createRealEngine>>["engine"]) => void,
  frames: number,
): Promise<number> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
  try {
    const { engine, advance } = handle;
    await engine.use(plugin);
    await engine.use(BoxActor._plugin);
    let started = 0;
    engine.run(() => {
      onAnyContact(() => {
        started += 1;
      });
    });
    spawn(engine);
    await advance(frames, DT);
    return started;
  } finally {
    await handle.dispose();
  }
}

function spawnPair(left: Filter, right: Filter) {
  return (engine: Awaited<ReturnType<typeof createRealEngine>>["engine"]): void => {
    void engine;
    BoxActor._plugin.spawn({
      x: 0,
      y: 2,
      z: 0,
      ...left,
      gravityScale: 0,
      dynamic: true,
      w: 1,
      h: 1,
      d: 1,
    });
    BoxActor._plugin.spawn({
      x: 0.2,
      y: 2,
      z: 0,
      ...right,
      gravityScale: 0,
      dynamic: true,
      w: 1,
      h: 1,
      d: 1,
    });
  };
}

function zeroGravity(): ReturnType<typeof Physics3DPlugin> {
  return Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } });
}

function positionY(physics: Physics3DAPI, id: EntityId): number {
  const state = physics.getBodyState(id);
  if (state?.position === null || state?.position === undefined) {
    throw new Error("expected a physics body position");
  }
  return state.position.y;
}

/** Dynamic 1×1×1 box at `x`, two metres up. */
function spawnFaller(x: number, group: PhysicsGroup): EntityId {
  return BoxActor._plugin.spawn({
    x,
    y: 2,
    z: 0,
    group,
    gravityScale: 1,
    dynamic: true,
    w: 1,
    h: 1,
    d: 1,
  });
}

function instanceId(spawned: EntityId): EntityId {
  const api = BoxActor._instances.get(spawned)?.api;
  if (api === undefined) throw new Error("expected an actor instance");
  return api.id;
}

/** Ground under two fallers. Returns the falling y, then the resting y. */
async function groundYs(placeGround: (physics: Physics3DAPI) => void): Promise<[number, number]> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
  try {
    const { engine, advance } = handle;
    await engine.use(Physics3DPlugin({ gravity: { x: 0, y: -9.81, z: 0 } }));
    await engine.use(BoxActor._plugin);
    await engine.use(CompoundGroundActor._plugin);
    await engine.use(MeshGroundActor._plugin);
    const physics = engine.inject("physics3d");
    placeGround(physics);
    const fallingId = spawnFaller(-6, Groups.solid);
    const restingId = spawnFaller(6, Groups.ghost);
    await advance(120, DT);
    return [positionY(physics, instanceId(fallingId)), positionY(physics, instanceId(restingId))];
  } finally {
    await handle.dispose();
  }
}

describe("physics3d layers on a real engine", () => {
  it("unlinked groups produce no contact and linked groups do", async () => {
    const excluded = await countStarted(
      zeroGravity(),
      spawnPair({ group: Groups.solid }, { group: Groups.ghost }),
      CONTACT_FRAMES,
    );
    const included = await countStarted(
      zeroGravity(),
      spawnPair({ group: Groups.solid }, { group: Groups.friend }),
      CONTACT_FRAMES,
    );
    expect(excluded).toBe(0);
    expect(included).toBeGreaterThan(0);
  });

  it("a dynamic box whose group excludes the ground falls through it", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: -9.81, z: 0 } }));
      await engine.use(BoxActor._plugin);
      BoxActor._plugin.spawn({
        x: 0,
        y: 0,
        z: 0,
        group: Groups.solid,
        gravityScale: 0,
        dynamic: false,
        w: 40,
        h: 1,
        d: 40,
      });
      const fallingId = BoxActor._plugin.spawn({
        x: -6,
        y: 2,
        z: 0,
        group: Groups.ghost,
        gravityScale: 1,
        dynamic: true,
        w: 1,
        h: 1,
        d: 1,
      });
      const restingId = BoxActor._plugin.spawn({
        x: 6,
        y: 2,
        z: 0,
        group: Groups.solid,
        gravityScale: 1,
        dynamic: true,
        w: 1,
        h: 1,
        d: 1,
      });
      await advance(120, DT);
      const physics = engine.inject("physics3d");
      const falling = BoxActor._instances.get(fallingId)?.api;
      const resting = BoxActor._instances.get(restingId)?.api;
      if (falling === undefined || resting === undefined) {
        throw new Error("expected both actor instances");
      }
      expect(positionY(physics, falling.id)).toBeLessThan(0);
      const rested = positionY(physics, resting.id);
      expect(rested).toBeGreaterThan(0.5);
      expect(rested).toBeLessThan(2);
    } finally {
      await handle.dispose();
    }
  });

  it("a convex collider with an excluded mask produces no contact", async () => {
    async function convexContacts(includeOther: boolean): Promise<number> {
      const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
      try {
        const { engine, advance } = handle;
        await engine.use(zeroGravity());
        await engine.use(ConvexActor._plugin);
        const other = includeOther ? Groups.friend : Groups.ghost;
        let started = 0;
        engine.run(() => {
          onAnyContact(() => {
            started += 1;
          });
        });
        ConvexActor._plugin.spawn({ x: 0, group: Groups.solid });
        ConvexActor._plugin.spawn({ x: 0.2, group: other });
        await advance(CONTACT_FRAMES, DT);
        return started;
      } finally {
        await handle.dispose();
      }
    }

    expect(await convexContacts(false)).toBe(0);
    expect(await convexContacts(true)).toBeGreaterThan(0);
  });

  it("a bulk static box takes its group: only a box of that group rests on it", async () => {
    const [falling, resting] = await groundYs((physics) => {
      physics.bulkSpawnStaticBoxes({
        positions: new Float32Array([0, 0, 0]),
        halfExtents: new Float32Array([20, 0.5, 20]),
        group: Groups.ghost,
      });
    });
    expect(falling).toBeLessThan(0);
    expect(resting).toBeGreaterThan(0.5);
  });

  it("a compound collider takes its group: only a box of that group rests on it", async () => {
    const [falling, resting] = await groundYs(() => {
      CompoundGroundActor._plugin.spawn({ group: Groups.ghost });
    });
    expect(falling).toBeLessThan(0);
    expect(resting).toBeGreaterThan(0.5);
  });

  it("a mesh takes its group: only a box of that group rests on it", async () => {
    const [falling, resting] = await groundYs(() => {
      MeshGroundActor._plugin.spawn({ group: Groups.ghost });
    });
    expect(falling).toBeLessThan(0);
    expect(resting).toBeGreaterThan(0.5);
  });
});
