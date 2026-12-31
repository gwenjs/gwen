/** `onContact` and `onContactEnd` made in a state of `useStates()`, on real wasm, 60 Hz. */
import { describe, expect, it } from "vitest";
import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent } from "#gwen/core";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onEnable,
  onReset,
  useActor,
  useActorPool,
  useStates,
} from "#gwen/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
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

/** The calls made so far. `take` empties it. */
function journal() {
  const calls: string[] = [];
  return {
    note: (line: string) => (): void => void calls.push(line),
    take: (): string[] => calls.splice(0),
    /** A start and an end listener, both named `by`. */
    listen(by: string): void {
      onContact(() => void calls.push(`start ${by}`));
      onContactEnd(() => void calls.push(`end ${by}`));
    },
  };
}

/** A real physics2d engine with no gravity, disposed after `body`. */
async function withWorld(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
  try {
    await handle.engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 }, pixelsPerMeter: 1 }));
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** A pool of one solid box at the origin, and `touch` to put a dynamic box on it or away. */
async function contactPool(handle: RealEngineHandle, factory: () => void) {
  const { engine } = handle;
  const physics = engine.inject("physics2d");
  const Actor = defineActor("contact-state", Prefab, () => {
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
  const put = async (on: boolean): Promise<void> => {
    physics.teleportBody(other, on ? 0 : 100, 0);
    physics.setLinearVelocity(other, 0, 0);
    await handle.advance(3, STEP);
  };
  return {
    /** The lengths of the five callback lists of the actor. */
    lists(id: EntityId) {
      const instance = Actor._instances.get(id);
      return {
        enable: instance?._enable.length,
        disable: instance?._disable.length,
        reset: instance?._reset.length,
        destroy: instance?._destroy.length,
        release: instance?._release.length,
      };
    },
    acquire: (): EntityId => engine.run(() => pool.acquire()),
    /** Release at the end of this frame: the step that sees the frozen body is the next one. */
    async release(id: EntityId): Promise<void> {
      pool.release(id);
      await handle.advance(1, STEP);
    },
    put,
    /** How many `onEnable`, `onDisable`, `onReset` and `onDestroy` callbacks the actor holds. */
    held(id: EntityId): number[] {
      const instance = Actor._instances.get(id);
      const lists = [instance?._enable, instance?._disable, instance?._reset, instance?._destroy];
      return lists.map((list) => list?.length ?? -1);
    },
    /** One whole contact: the box comes, then goes. */
    async touch(): Promise<void> {
      await put(true);
      await put(false);
    },
  };
}

describe("a contact made in a state", () => {
  it("a contact made in a state ends with the state", async () => {
    await withWorld(async (handle) => {
      const { note, take, listen } = journal();
      let go = (_to: "a" | "b" | "c"): void => {};
      let next: "a" | "b" | "c" = "a";
      let fail = false;
      const pool = await contactPool(handle, () => {
        onReset(() => states.go(next));
        const states = useStates("a", {
          a: {
            enter: () => {
              listen("a");
              onEnable(() => {
                if (fail) throw boom;
              });
            },
          },
          b: {},
          // Its `onEnable` leaves it, in the middle of the reuse.
          c: {
            enter: () => {
              listen("c");
              onEnable(() => states.go("a"));
              onEnable(note("never"));
            },
          },
        });
        go = (to) => states.go(to);
      });
      const id = pool.acquire();
      const one = pool.held(id);
      for (const to of ["b", "a", "b", "a"] as const) go(to);
      await pool.touch();
      const thirdEntry = take();
      for (let i = 0; i < 200; i++) {
        go("b");
        go("a");
      }
      const manyEntries = pool.held(id);
      go("b");
      await pool.touch();
      const inB = take();

      // Released during `a`, while the box touches it.
      go("a");
      await pool.put(true);
      take();
      await pool.release(id);
      await pool.put(false);
      const released = take();
      pool.acquire();
      await pool.touch();
      const nextLife = take();

      // A reuse leaves `c` for `a`, then fails, before the step that ends the released contacts.
      await pool.put(true);
      await pool.release(id);
      take();
      next = "c";
      fail = true;
      expect(() => pool.acquire()).toThrow(boom);
      await handle.advance(3, STEP);
      const failed = take();

      expect({ thirdEntry, manyEntries, inB, released, nextLife, failed }).toEqual({
        thirdEntry: ["start a", "end a"],
        manyEntries: one,
        inB: [],
        released: [],
        nextLife: ["start a", "end a"],
        failed: [],
      });
    });
  });

  it("a contact begun in a state and ended in the next one calls no onContactEnd", async () => {
    await withWorld(async (handle) => {
      const { take, listen } = journal();
      let go = (): void => {};
      const pool = await contactPool(handle, () => {
        listen("factory");
        const states = useStates("a", {
          a: { enter: () => listen("a") },
          b: { enter: () => listen("b") },
        });
        go = () => states.go("b");
      });
      pool.acquire();
      await pool.put(true);
      const begun = take();
      go();
      await pool.put(false);

      expect([begun, take()]).toEqual([
        ["start factory", "start a"],
        ["end factory", "end b"],
      ]);
    });
  });

  it("200 entries hold the callbacks of one, and a contact made in enter adds none", async () => {
    await withWorld(async (handle) => {
      const { take, listen } = journal();
      let go = (_to: "a" | "b"): void => {};
      const pool = await contactPool(handle, () => {
        const states = useStates("b", { a: { enter: () => listen("a") }, b: {} });
        go = (to) => states.go(to);
      });
      const id = pool.acquire();
      const outside = pool.lists(id);
      go("a");
      const one = pool.lists(id);
      await pool.touch();
      const heard = take();
      for (let i = 1; i < 200; i++) {
        go("b");
        go("a");
      }
      const many = pool.lists(id);
      await pool.touch();

      expect({
        added: [one.enable, one.disable],
        many,
        heard,
        heardAfterMany: take(),
      }).toEqual({
        added: [outside.enable, outside.disable],
        many: one,
        heard: ["start a", "end a"],
        heardAfterMany: ["start a", "end a"],
      });
    });
  });

  it("a contact of a factory lasts the life and is silent in the pool", async () => {
    await withWorld(async (handle) => {
      const { take, listen } = journal();
      let go = (): void => {};
      let fail = false;
      const pool = await contactPool(handle, () => {
        onEnable(() => {
          if (fail) throw boom;
        });
        listen("factory");
        const states = useStates("a", { a: { enter: () => listen("a") }, b: {} });
        go = () => states.go("b");
      });
      const id = pool.acquire();
      go();
      await pool.touch();
      const inB = take();

      await pool.put(true);
      take();
      await pool.release(id);
      await pool.put(false);
      const released = take();

      pool.acquire();
      go();
      await pool.touch();
      const nextLife = take();

      await pool.put(true);
      await pool.release(id);
      take();
      fail = true;
      expect(() => pool.acquire()).toThrow(boom);
      await handle.advance(3, STEP);
      const failed = take();

      expect({ inB, released, nextLife, failed }).toEqual({
        inB: ["start factory", "end factory"],
        released: [],
        nextLife: ["start factory", "end factory"],
        failed: [],
      });
    });
  });

  it("exit and a spawned factory keep the two callbacks, enter keeps none", async () => {
    /** How many `onEnable` and `onDisable` callbacks each place added. */
    const added: Record<string, unknown> = {};
    await withWorld(async (handle) => {
      const { listen } = journal();
      const Child = defineActor("contact-state-child", Prefab, () => listen("child"));
      await handle.engine.use(Child._plugin);
      let go = (_to: "a" | "b" | "c"): void => {};
      let child: EntityId | undefined;
      let left = false;
      const pool = await contactPool(handle, () => {
        const children = useActor(Child);
        const states = useStates("a", {
          a: {
            exit: () => {
              if (!left) listen("exit");
              left = true;
            },
          },
          b: {},
          c: {
            enter: () => {
              listen("enter");
              child = children.spawn();
            },
          },
        });
        go = (to) => states.go(to);
      });
      const id = pool.acquire();
      /** What `to` adds to the lists of the actor. */
      const adds = (to: "b" | "c"): number[] => {
        const before = pool.lists(id);
        go(to);
        const after = pool.lists(id);
        return [
          (after.enable ?? 0) - (before.enable ?? 0),
          (after.disable ?? 0) - (before.disable ?? 0),
        ];
      };
      added.exit = adds("b");
      added.enter = adds("c");
      const spawned = child === undefined ? undefined : Child._instances.get(child);
      added.spawnedFactory = [spawned?._enable.length, spawned?._disable.length];
    });

    /** By path to `exit`: what the pool heard, then the next life. A fresh actor for each. */
    const heard: Record<string, unknown> = {};
    for (const path of ["go", "release", "failed reuse"] as const) {
      await withWorld(async (handle) => {
        const { take, listen } = journal();
        let go = (): void => {};
        // The one `exit` that subscribes.
        let armed = path !== "failed reuse";
        let fail = false;
        const pool = await contactPool(handle, () => {
          const states = useStates("a", {
            a: {
              exit: () => {
                if (armed) listen("exit");
                armed = false;
              },
            },
            b: {},
          });
          go = () => states.go("b");
          // After `useStates`: a failed reuse has entered `a`, so it runs `exit`.
          onEnable(() => {
            if (fail) throw boom;
          });
        });
        const id = pool.acquire();
        if (path === "go") go();
        await pool.put(true);
        take();
        await pool.release(id);
        if (path === "failed reuse") {
          armed = true;
          fail = true;
          expect(() => pool.acquire()).toThrow(boom);
        }
        await pool.put(false);
        const released = take();
        fail = false;
        pool.acquire();
        await pool.touch();
        heard[path] = { released, nextLife: take() };
      });
    }

    const kept = { released: [], nextLife: ["start exit", "end exit"] };
    expect({ added, heard }).toEqual({
      added: { exit: [2, 2], enter: [0, 0], spawnedFactory: [2, 2] },
      heard: { go: kept, release: kept, "failed reuse": kept },
    });
  });
});
