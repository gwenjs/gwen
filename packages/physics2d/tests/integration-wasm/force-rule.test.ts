/**
 * The 2D force rule of `useDynamicBody()` on the real wasm engine, the same as 3D: `applyForce` on
 * a disabled body does nothing, and a force left over from a disabled frame is dropped.
 * Gravity is 0, so any velocity comes from a force.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import type { Physics2DAPI } from "../../src/types/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const DT = 0.016;
const Marker = defineComponent({ name: "ForceRuleMarker", schema: { v: Types.u32 } });
const Pusher = defineActor(definePrefab([{ def: Marker, defaults: { v: 1 } }]), () =>
  useDynamicBody({ gravityScale: 0 }),
);

describe("physics2d real wasm force rule", () => {
  let handle: RealEngineHandle;
  let id: EntityId;

  beforeEach(async () => {
    handle = await createRealEngine({ variant: "physics2d", maxEntities: 32, physicsHz: 60 });
    await handle.engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 }, maxEntities: 32 }));
    await handle.engine.use(Pusher._plugin);
    id = Pusher._plugin.spawn();
    // The first frame of a real engine runs no hook: warm it up so the next frames do.
    await handle.advance(1, DT);
  });

  afterEach(async () => {
    await handle.dispose();
  });

  /** The actor's body handle. */
  function bodyOf() {
    const body = Pusher._instances.get(id)?.api;
    if (body === undefined) throw new Error("expected the actor instance");
    return body;
  }

  /** The body's velocity along x, read from the engine. */
  const velocityX = () => handle.engine.inject("physics2d").getLinearVelocity(id)?.x;

  it("applyForce on a disabled body does nothing", async () => {
    const body = bodyOf();
    body.disable();
    body.applyForce(100, 0);
    body.enable();
    await handle.advance(1, DT);
    expect(velocityX()).toBe(0);
  });

  it("a force left over from a disabled frame is dropped", async () => {
    const body = bodyOf();
    body.applyForce(100, 0);
    body.disable();
    await handle.advance(1, DT);
    body.enable();
    await handle.advance(1, DT);
    expect(velocityX()).toBe(0);
  });
});
