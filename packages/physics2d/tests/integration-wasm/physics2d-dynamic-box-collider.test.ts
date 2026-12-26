/**
 * An actor that calls `useDynamicBody` and `useBoxCollider`, in either order, owns one dynamic
 * body that carries only the box collider. Every case runs on the real `gwen-core` WASM through
 * `createRealEngine`, at 60 Hz, with the default `pixelsPerMeter` (50) and the default gravity.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { DynamicBodyHandle, Physics2DAPI, Physics2DConfig } from "../../src/types/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const STEP = 1 / 60;
/** The static ground is centred at y = 300 and 20 high: its top face is at y = 290. */
const GROUND_TOP = 290;

const Marker = defineComponent({
  name: "PhysicsDynamicBoxMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  /** Number of contacts that started since the world opened. */
  readonly started: () => number;
}

const opened: World[] = [];

/** Every engine a case opened is released after it. */
afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  for (const world of worlds) await world.handle.dispose();
});

/** A real physics2d engine with a wide static ground under the origin. Released in `afterEach`. */
async function openWorld(config: Physics2DConfig = {}): Promise<World> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, ...config }));
    let started = 0;
    handle.engine.hooks.hook("physics:collision", (contacts) => {
      for (const contact of contacts) if (contact.started) started += 1;
    });
    const physics = handle.engine.inject("physics2d");
    const ground = handle.engine.createEntity();
    physics.addRigidBody(ground, "fixed", 0, 300);
    physics.addBoxCollider(ground, 500, 10);
    const world: World = { handle, physics, started: () => started };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** An actor whose factory is `setup`. Each call builds a new definition, so no world shares one. */
function actor<API>(setup: () => API) {
  return defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), setup);
}

/** Registers `def` on the world's engine and spawns it at the origin. */
async function spawn(world: World, def: ReturnType<typeof actor>): Promise<EntityId> {
  await world.handle.engine.use(def._plugin);
  return world.handle.engine.run(() => useActor(def).spawn());
}

function centreY(world: World, id: EntityId): number {
  const found = world.physics.getPosition(id);
  if (found === null) throw new Error("expected a physics body");
  return found.y;
}

const dynamicThenBox = () => {
  useDynamicBody({ fixedRotation: true });
  useBoxCollider({ w: 2, h: 2 });
};

describe("useDynamicBody with useBoxCollider through the real WASM", () => {
  it("dynamic body then box collider spawns without throwing", async () => {
    const world = await openWorld();
    const Crate = actor(dynamicThenBox);
    await world.handle.engine.use(Crate._plugin);
    expect(() => world.handle.engine.run(() => useActor(Crate).spawn())).not.toThrow();
  });

  it("dynamic body then box collider owns one dynamic body", async () => {
    const world = await openWorld();
    const id = await spawn(world, actor(dynamicThenBox));
    expect(world.physics.hasBody(id)).toBe(true);
    expect(world.physics.getBodyKind(id)).toBe("dynamic");
  });

  it("dynamic body with a box collider rests on a static ground at the box bottom", async () => {
    const world = await openWorld();
    const id = await spawn(world, actor(dynamicThenBox));
    await world.handle.advance(240, STEP);
    expect(centreY(world, id)).toBeCloseTo(GROUND_TOP - 1, 0);
  });

  it("box collider then dynamic body spawns, is dynamic and rests like the other order", async () => {
    const world = await openWorld();
    const Crate = actor(() => {
      useBoxCollider({ w: 2, h: 2 });
      useDynamicBody({ fixedRotation: true });
    });
    await world.handle.engine.use(Crate._plugin);
    let id: EntityId | undefined;
    expect(() => {
      id = world.handle.engine.run(() => useActor(Crate).spawn());
    }).not.toThrow();
    if (id === undefined) throw new Error("expected the spawn to return an id");
    expect(world.physics.getBodyKind(id)).toBe("dynamic");
    await world.handle.advance(240, STEP);
    expect(centreY(world, id)).toBeCloseTo(GROUND_TOP - 1, 0);
  });

  it("dynamic body with a box collider does not keep the default box", async () => {
    const world = await openWorld();
    const id = await spawn(world, actor(dynamicThenBox));
    await world.handle.advance(240, STEP);
    // A leftover default box (one metre, 50 world units) would rest at GROUND_TOP - 25.
    expect(centreY(world, id)).toBeGreaterThan(GROUND_TOP - 2);
  });

  it("disable then enable keeps the box collider on the dynamic body", async () => {
    const world = await openWorld();
    let body: DynamicBodyHandle | undefined;
    const Crate = actor(() => {
      body = useDynamicBody({ fixedRotation: true });
      useBoxCollider({ w: 2, h: 2 });
    });
    const id = await spawn(world, Crate);
    if (body === undefined) throw new Error("expected the factory to run");
    body.disable();
    body.enable();
    await world.handle.advance(240, STEP);
    expect(world.physics.getBodyKind(id)).toBe("dynamic");
    expect(centreY(world, id)).toBeCloseTo(GROUND_TOP - 1, 0);
  });

  it("a wider object gives the 2d body no filter", async () => {
    const world = await openWorld({ gravity: { x: 0, y: 0 } });
    // A variable, not a literal: TypeScript lets the extra `mask` through.
    const wide = { fixedRotation: true, mask: 0 };
    await spawn(
      world,
      actor(() => {
        useDynamicBody(wide);
        useBoxCollider({ w: 2, h: 2 });
      }),
    );
    const other = world.handle.engine.createEntity();
    world.physics.addRigidBody(other, "dynamic", 0.5, 0);
    world.physics.addBoxCollider(other, 1, 1);
    await world.handle.advance(5, STEP);
    expect(world.started()).toBeGreaterThan(0);
  });

  describe("layer and mask", () => {
    const LAYERS: Physics2DConfig = { gravity: { x: 0, y: 0 }, layers: { solid: 0, ghost: 1 } };

    /** Starts contacts between the actor and a body of `otherLayer` that overlaps its box. */
    async function contactsWith(
      factory: () => void,
      otherLayer: "solid" | "ghost",
    ): Promise<number> {
      const world = await openWorld(LAYERS);
      await spawn(world, actor(factory));
      const other = world.handle.engine.createEntity();
      world.physics.addRigidBody(other, "dynamic", 0.5, 0);
      world.physics.addBoxCollider(other, 1, 1, { layer: otherLayer, mask: [otherLayer] });
      await world.handle.advance(5, STEP);
      return world.started();
    }

    it("the layer and mask of the dynamic body filter the box collider that has none", async () => {
      const dynamicThenPlainBox = () => {
        useDynamicBody({ layer: "solid", mask: ["solid"] });
        useBoxCollider({ w: 2, h: 2 });
      };
      const plainBoxThenDynamic = () => {
        useBoxCollider({ w: 2, h: 2 });
        useDynamicBody({ layer: "solid", mask: ["solid"] });
      };
      expect(await contactsWith(dynamicThenPlainBox, "ghost")).toBe(0);
      expect(await contactsWith(dynamicThenPlainBox, "solid")).toBeGreaterThan(0);
      expect(await contactsWith(plainBoxThenDynamic, "ghost")).toBe(0);
      expect(await contactsWith(plainBoxThenDynamic, "solid")).toBeGreaterThan(0);
    });

    it("the layer and mask of the box collider win over those of the dynamic body", async () => {
      const boxWins = () => {
        useDynamicBody({ layer: "solid", mask: ["solid"] });
        useBoxCollider({ w: 2, h: 2, layer: "ghost", mask: ["ghost"] });
      };
      expect(await contactsWith(boxWins, "ghost")).toBeGreaterThan(0);
      expect(await contactsWith(boxWins, "solid")).toBe(0);
    });
  });
});
