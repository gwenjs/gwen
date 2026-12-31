/** `onContact` and `onContactEnd` made in a state of `useStates()`, on real wasm, 60 Hz. */
import { describe, expect, it } from "vitest";
import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent } from "#gwen/core";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDisable,
  onEnable,
  onReset,
  useActorPool,
  useStates,
} from "#gwen/actor";
import { createRealEngine, setEntityDormant, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import { onContact, onContactEnd } from "../../src/index.js";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { Physics2DAPI } from "../../src/types/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const STEP = 1 / 60;
const Marker = defineComponent({
  name: "ContactStateMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
const boom = new Error("boom");

/** A pool of one solid box at the origin, and `touch` to put a dynamic box on it or away. */
async function contactPool(handle: RealEngineHandle, name: string, factory: () => void) {
  const { engine } = handle;
  const physics = engine.inject("physics2d");
  const Actor = defineActor(name, Prefab, () => {
    useStaticBody();
    useBoxCollider({ w: 1, h: 1 });
    factory();
  });
  await engine.use(Actor._plugin);
  const definition = defineActorPool(Actor, { size: 1 });
  await engine.use(definition.plugin);
  const pool = engine.run(() => useActorPool(definition));
  const other = engine.createEntity();
  engine.addComponent(other, Marker, { v: 0 });
  physics.addRigidBody(other, "dynamic", 100, 0, { gravityScale: 0 });
  physics.addBoxCollider(other, 0.5, 0.5);
  return {
    acquire: (): EntityId => engine.run(() => pool.acquire()),
    /** Release at the end of this frame: the step that sees the frozen body is the next one. */
    async release(id: EntityId): Promise<void> {
      pool.release(id);
      await handle.advance(1, STEP);
    },
    async touch(on: boolean): Promise<void> {
      physics.teleportBody(other, on ? 0 : 100, 0);
      physics.setLinearVelocity(other, 0, 0);
      await handle.advance(3, STEP);
    },
  };
}

describe("a contact made in a state", () => {
  it("a contact made in a state is heard after a go and not after a release", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
    try {
      const { engine } = handle;
      await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 }, pixelsPerMeter: 1 }));
      const calls: string[] = [];
      const take = (): string[] => calls.splice(0);
      /** What was heard, once each: every entry of a state adds its own listener. */
      const heard = (): string[] => [...new Set(take())];
      const listen = (): void => {
        onContact(() => void calls.push("start"));
        onContactEnd(() => void calls.push("end"));
        onDisable(() => void calls.push("off state"));
      };
      let fail = false;
      const throwOnEnable = (): void =>
        onEnable(() => {
          if (fail) throw boom;
        });

      // The first contact of the engine is made by a reuse that then fails.
      let pick: "a" | "b" = "a";
      const late = await contactPool(handle, "contact-state-late", () => {
        onReset(() => states.go(pick));
        const states = useStates("a", { a: {}, b: { enter: listen } });
        throwOnEnable();
      });
      const first = late.acquire();
      await late.touch(true);
      await late.release(first);
      pick = "b";
      fail = true;
      expect(() => late.acquire()).toThrow(boom);
      take();
      await late.touch(true);
      const lateFailed = take();
      await late.touch(false);
      fail = false;

      let go = (): void => {};
      let next: "a" | "b" = "a";
      const pool = await contactPool(handle, "contact-state", () => {
        onReset(() => states.go(next));
        const states = useStates("a", { a: { enter: listen }, b: {} });
        go = () => states.go("b");
        throwOnEnable();
      });
      const id = pool.acquire();
      go();
      await pool.touch(true);
      await pool.touch(false);
      const afterGo = take();

      // A sleeping entity ends its contacts, and they are heard: only a release mutes.
      await pool.touch(true);
      take();
      expect(setEntityDormant(engine, id, true)).toBe(true);
      await handle.advance(3, STEP);
      const asleep = take();
      expect(setEntityDormant(engine, id, false)).toBe(true);
      await handle.advance(3, STEP);
      take();

      await pool.release(id);
      await pool.touch(true);
      const released = take();

      // The next life starts in `b`: it still hears what `a` made in the first one.
      await pool.touch(false);
      next = "b";
      pool.acquire();
      await pool.touch(true);
      await pool.touch(false);
      const reused = heard();
      next = "a";

      // A reuse that fails before the step that ends the contacts of the released life.
      await pool.touch(true);
      await pool.release(id);
      fail = true;
      expect(() => pool.acquire()).toThrow(boom);
      take();
      await handle.advance(3, STEP);
      const failed = take();

      expect({ lateFailed, afterGo, asleep, released, reused, failed }).toEqual({
        lateFailed: [],
        afterGo: ["start", "end"],
        asleep: ["end"],
        released: [],
        reused: ["start", "end"],
        failed: [],
      });
    } finally {
      await handle.dispose();
    }
  });
});
