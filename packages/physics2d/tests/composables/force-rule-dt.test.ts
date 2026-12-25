/**
 * The 2D force rule for `dt`: a frame whose `dt` is not above zero drops the force, as in 3D.
 * A real engine and actor run the real `onBeforeUpdate`. The real `physics2d` service gets an
 * `applyImpulse` recorder, because the real wasm engine never hands the hook a `dt` of 0.
 */
import { afterEach, describe, expect, it } from "vitest";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import { createEngine } from "@gwenjs/core/node";
import { defineActor, definePrefab } from "#gwen/actor";
import { Physics2DPlugin } from "../../src/index.js";
import { useDynamicBody } from "../../src/composables/use-dynamic-body.js";

const Marker = defineComponent({ name: "ForceRuleDtMarker", schema: { v: Types.u32 } });
const Pusher = defineActor(definePrefab([{ def: Marker, defaults: { v: 1 } }]), () =>
  useDynamicBody({ gravityScale: 0 }),
);

let engine: Awaited<ReturnType<typeof createEngine>> | undefined;

afterEach(async () => {
  await engine?.stop();
  engine = undefined;
});

describe("useDynamicBody force dt rule", () => {
  it("a force is dropped when dt is not above zero", async () => {
    const running = await createEngine({ variant: "physics2d", maxEntities: 8 });
    engine = running;
    await running.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
    const impulses: Array<readonly [EntityId, number, number]> = [];
    // On the service itself: the actor body finds its world by that object.
    running.inject("physics2d").applyImpulse = (id: EntityId, x: number, y: number): void => {
      impulses.push([id, x, y]);
    };
    await running.use(Pusher._plugin);
    const body = Pusher._instances.get(Pusher._plugin.spawn())?.api;
    if (body === undefined) throw new Error("expected the actor instance");

    body.applyForce(100, 0);
    await running.advance(0);
    await running.advance(0.016);

    expect(impulses).toEqual([]);
  });
});
