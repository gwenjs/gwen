/** On real wasm, `useSelf()` ends its own actor, and a pooled child taken back leaves its parent. */
import { describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { GwenContextError, unpackEntityId, useEngine } from "../../src/index";
import { onUpdate, useQuery } from "../../src/system/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  onRelease,
  onStart,
  useActor,
  useActorPool,
  useChildren,
  useEntityId,
} from "../../src/actor/index";
import type { ChildrenHandle } from "../../src/actor/index";
import type { ActorSelf } from "../../src/actor/runtime/use-self";
import { createRealEngine } from "./harness.js";

const STEP = 1 / 60;
const Body = defineComponent({
  name: "UseSelfBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

function hasUseSelf(value: unknown): value is { useSelf: () => ActorSelf } {
  if (typeof value !== "object" || value === null) return false;
  return "useSelf" in value && typeof value.useSelf === "function";
}

/** `useSelf`, loaded by a path the compiler does not follow: a missing module fails the assertion. */
async function loadUseSelf(): Promise<() => ActorSelf> {
  const path: string = "../../src/actor/runtime/use-self.js";
  const loaded: unknown = await import(/* @vite-ignore */ path).catch(() => undefined);
  expect(hasUseSelf(loaded), "use-self.ts exports useSelf()").toBe(true);
  if (!hasUseSelf(loaded)) throw new Error("no useSelf()");
  return loaded.useSelf;
}

interface Rig {
  readonly engine: GwenEngine;
  /** Every `warn` entry of this engine, in order. */
  readonly warns: GwenLogEntry[];
  /** Stop the engine and free its WASM bridge. */
  readonly stop: () => Promise<void>;
}

/** Boot a real engine, run `body` on it, then dispose it. */
async function withEngine(body: (rig: Rig) => Promise<void>): Promise<void> {
  const warns: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: {
      providers: [{ handle: (entry) => void (entry.level === "warn" && warns.push(entry)) }],
    },
  });
  try {
    await handle.advance(0, STEP);
    await body({ engine: handle.engine, warns, stop: () => handle.dispose() });
  } finally {
    await handle.dispose();
  }
}

/** Run `body` inside an open chunk loop, and return what it returned. */
function inLoop<T>(engine: GwenEngine, body: () => T): T | undefined {
  engine.addComponent(engine.createEntity(), Body, { x: 0 });
  let out: T | undefined;
  for (const _chunk of engine.run(() => useQuery([Body]))) out ??= engine.run(body);
  return out;
}

/** Run `body` inside the next frame, and return what it returned: `undefined` when it threw. */
async function inFrame<T>(engine: GwenEngine, body: () => T): Promise<T | undefined> {
  let out: T | undefined;
  const off = engine.hooks.hook("engine:update", () => {
    off();
    out = body();
  });
  await engine.advance(STEP);
  return out;
}

/** What `fn` throws, or `undefined`. */
function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error;
  }
}

const place = (entityId: EntityId) => ({ entityId, api: undefined, moveTo() {}, despawn() {} });

/** A `useChildren()` handle per spawned parent, and `adopt` of a bare entity id. */
async function parents(engine: GwenEngine) {
  const handles = new Map<EntityId, ChildrenHandle>();
  const Parent = defineActor("use-self-parent", prefab, () => {
    handles.set(useEntityId(), useChildren());
  });
  await engine.use(Parent._plugin);
  return {
    handles,
    spawn: (): EntityId => engine.run(() => Parent._plugin.spawn()),
    adopt: (parent: EntityId, child: EntityId) => handles.get(parent)?.adopt(place(child)),
  };
}

/** A pool of eight, each child with its own children. `releases` lists each `onRelease`. */
async function childPool(engine: GwenEngine) {
  const releases: EntityId[] = [];
  const handles = new Map<EntityId, ChildrenHandle>();
  const Child = defineActor("use-self-child", prefab, () => {
    const id = useEntityId();
    handles.set(id, useChildren());
    onRelease(() => void releases.push(id));
  });
  await engine.use(Child._plugin);
  const definition = defineActorPool(Child, { size: 8 });
  await engine.use(definition.plugin);
  return { pool: engine.run(() => useActorPool(definition)), releases, handles };
}

describe("useSelf", () => {
  it("gives the id and a release that needs no this", async () => {
    const useSelf = await loadUseSelf();
    await withEngine(async ({ engine }) => {
      let got: { id: EntityId; own: EntityId; release: () => void } | undefined;
      const Actor = defineActor("detached", prefab, () => {
        const { id, release } = useSelf();
        got = { id, own: useEntityId(), release };
      });
      await engine.use(Actor._plugin);
      const spawned = engine.run(() => Actor._plugin.spawn());
      const before = engine.isAlive(spawned);
      got?.release();
      expect([got?.id, got?.own, before, engine.isAlive(spawned)]).toEqual([
        spawned,
        spawned,
        true,
        false,
      ]);
    });
  });

  it("ends an unpooled actor and its children at once", async () => {
    const useSelf = await loadUseSelf();
    await withEngine(async ({ engine }) => {
      const log: string[] = [];
      let kid: EntityId | undefined;
      let alive: (boolean | undefined)[] = [];
      const Kid = defineActor("kid", prefab, () => onDestroy(() => void log.push("kid destroy")));
      const Actor = defineActor("updating", prefab, () => {
        const self = useSelf();
        const core = useEngine();
        const children = useChildren();
        onStart(() => void (kid = children.add(Kid).entityId));
        onDestroy(() => void log.push("actor destroy"));
        onUpdate(() => {
          log.push("update");
          self.release();
          alive = [core.isAlive(self.id), kid === undefined ? undefined : core.isAlive(kid)];
        });
      });
      await engine.use(Kid._plugin);
      await engine.use(Actor._plugin);
      engine.run(() => Actor._plugin.spawn());
      await engine.advance(STEP);
      await engine.advance(STEP);
      expect([alive, log]).toEqual([
        [false, false],
        ["update", "kid destroy", "actor destroy"],
      ]);
    });
  });

  it("ends an actor that releases while it starts", async () => {
    const useSelf = await loadUseSelf();
    for (const at of ["factory", "start"] as const) {
      for (const path of ["frame", "loop"] as const) {
        await withEngine(async ({ engine }) => {
          let destroys = 0;
          const Actor = defineActor("starting", prefab, () => {
            const self = useSelf();
            onDestroy(() => void (destroys += 1));
            if (at === "factory") self.release();
            else onStart(() => self.release());
          });
          await engine.use(Actor._plugin);
          const spawn = () => Actor._plugin.spawn();
          const got = path === "frame" ? await inFrame(engine, spawn) : inLoop(engine, spawn);
          const listed = engine.run(() => useActor(Actor).count());
          const alive = got !== undefined && engine.isAlive(got);
          expect([at, path, typeof got, alive, destroys, listed]).toEqual([
            at,
            path,
            "bigint",
            false,
            1,
            0,
          ]);
        });
      }
    }
  });

  it("ends every row of a chunk loop once", async () => {
    const useSelf = await loadUseSelf();
    await withEngine(async ({ engine }) => {
      const selves: ActorSelf[] = [];
      const destroyed: EntityId[] = [];
      const Actor = defineActor("row", prefab, () => {
        const self = useSelf();
        selves.push(self);
        onDestroy(() => void destroyed.push(self.id));
      });
      await engine.use(Actor._plugin);
      const ids = Array.from({ length: 12 }, () => engine.run(() => Actor._plugin.spawn()));
      let row = 0;
      for (const chunk of engine.run(() => useQuery([Body]))) {
        for (let i = 0; i < chunk.count; i += 1) {
          selves[row]?.release();
          row += 1;
        }
      }
      expect([row, ids.filter((id) => engine.isAlive(id)), destroyed]).toEqual([12, [], ids]);
    });
  });

  it("takes a second call of the same frame in silence", async () => {
    const useSelf = await loadUseSelf();
    for (const at of ["factory", "start", "update", "destroy"] as const) {
      await withEngine(async ({ engine, warns }) => {
        let destroys = 0;
        let kept: ActorSelf | undefined;
        const Actor = defineActor("twice", prefab, () => {
          const self = useSelf();
          const other = useSelf();
          kept = self;
          const twice = (): void => {
            self.release();
            other.release();
          };
          onDestroy(() => {
            destroys += 1;
            if (at === "destroy") self.release();
          });
          if (at === "factory") twice();
          if (at === "start") onStart(twice);
          if (at === "update") onUpdate(twice);
          if (at === "destroy") onUpdate(() => self.release());
        });
        await engine.use(Actor._plugin);
        engine.run(() => Actor._plugin.spawn());
        if (at === "factory" || at === "start") kept?.release();
        else await engine.advance(STEP);
        expect([at, destroys, warns.map((entry) => entry.message)]).toEqual([at, 1, []]);
      });
    }
  });

  it("ignores a call after the life and warns in dev", async () => {
    const useSelf = await loadUseSelf();
    const warned = (warns: GwenLogEntry[], name: string, id: EntityId | undefined) =>
      warns.map((entry) => [
        ["useSelf", name, String(id)].every((part) => entry.message.includes(part)),
        entry.payload,
      ]);
    const expected = (name: string, id: EntityId | undefined, calls: number) =>
      __GWEN_DEV__
        ? Array.from({ length: calls }, () => [true, { actorName: name, entityId: String(id) }])
        : [];

    // Asleep in its pool.
    await withEngine(async ({ engine, warns }) => {
      let self: ActorSelf | undefined;
      const Actor = defineActor("sleeper", prefab, () => void (self = useSelf()));
      await engine.use(Actor._plugin);
      const definition = defineActorPool(Actor, { size: 4 });
      await engine.use(definition.plugin);
      const pool = engine.run(() => useActorPool(definition));
      const id = pool.acquire();
      pool.release(id);
      await engine.advance(STEP);
      const before = pool.stats();
      self?.release();
      self?.release();
      await engine.advance(STEP);
      expect([pool.stats(), engine.isAlive(id), pool.acquire()]).toEqual([before, true, id]);
      expect(warned(warns, "sleeper", id)).toEqual(expected("sleeper", id, 2));
    });

    // Ended in an earlier frame.
    await withEngine(async ({ engine, warns }) => {
      let self: ActorSelf | undefined;
      const Actor = defineActor("gone", prefab, () => void (self = useSelf()));
      await engine.use(Actor._plugin);
      const id = engine.run(() => Actor._plugin.spawn());
      self?.release();
      await engine.advance(STEP);
      self?.release();
      expect(warned(warns, "gone", id)).toEqual(expected("gone", id, 1));
    });

    // Ended by another, and its slot reused.
    await withEngine(async ({ engine, warns }) => {
      const selves: ActorSelf[] = [];
      let destroys = 0;
      const Actor = defineActor("replaced", prefab, () => {
        selves.push(useSelf());
        onDestroy(() => void (destroys += 1));
      });
      await engine.use(Actor._plugin);
      const old = engine.run(() => Actor._plugin.spawn());
      engine.destroyEntity(old);
      const next = engine.run(() => Actor._plugin.spawn());
      selves[0]?.release();
      expect([unpackEntityId(next).index, engine.isAlive(next), destroys]).toEqual([
        unpackEntityId(old).index,
        true,
        1,
      ]);
      expect(warned(warns, "replaced", old)).toEqual(expected("replaced", old, 1));
    });
  });

  it("keeps the engine of its actor", async () => {
    const useSelf = await loadUseSelf();
    await withEngine((one) =>
      withEngine(async (two) => {
        const selves: ActorSelf[] = [];
        const destroyed: GwenEngine[] = [];
        const Actor = defineActor("shared", prefab, () => {
          selves.push(useSelf());
          const core = useEngine();
          onDestroy(() => void destroyed.push(core));
        });
        await one.engine.use(Actor._plugin);
        await two.engine.use(Actor._plugin);
        const spawn = (engine: GwenEngine): EntityId => engine.run(() => Actor._plugin.spawn());
        const ids = [spawn(one.engine), spawn(two.engine)] as const;
        const alive = (): boolean[] => [one.engine.isAlive(ids[0]), two.engine.isAlive(ids[1])];
        two.engine.run(() => selves[0]?.release());
        const first = alive();
        selves[1]?.release();
        expect([first, alive(), destroyed]).toEqual([
          [false, true],
          [false, false],
          [one.engine, two.engine],
        ]);

        spawn(one.engine);
        await one.engine.advance(STEP);
        await one.stop();
        // One that was alive at the stop, and one that had ended in an earlier frame.
        selves[2]?.release();
        selves[0]?.release();
        expect([selves.length, one.warns]).toEqual([3, []]);
      }),
    );
  });

  it("throws outside an actor factory", async () => {
    const useSelf = await loadUseSelf();
    await withEngine(async ({ engine }) => {
      let inStart: unknown;
      const Actor = defineActor("late", prefab, () => {
        onStart(() => void (inStart = thrownBy(useSelf)));
      });
      await engine.use(Actor._plugin);
      engine.run(() => Actor._plugin.spawn());
      const errors = [thrownBy(useSelf), engine.run(() => thrownBy(useSelf)), inStart];
      expect(
        errors.map((error) =>
          error instanceof GwenContextError ? [error.code, error.composable] : error,
        ),
      ).toEqual(Array.from({ length: 3 }, () => ["CORE:OUTSIDE_ACTOR_CONTEXT", "useSelf"]));
    });
  });
});

describe("a pooled child taken back by its pool", () => {
  it("takes a released pooled child out of its parent", () =>
    withEngine(async ({ engine, warns }) => {
      const kit = await parents(engine);
      const { pool, releases } = await childPool(engine);
      const first = kit.spawn();
      const child = pool.acquire();
      kit.adopt(first, child);
      pool.release(child);
      await engine.advance(STEP);
      const again = pool.acquire();
      engine.destroyEntity(first);
      expect([again, releases, pool.stats().active]).toEqual([child, [child], 1]);

      // A detach is silent only for a listed child, alive, that no parent holds.
      const [owner, other] = [kit.spawn(), kit.spawn()];
      const [taken, dead, moved] = [pool.acquire(), pool.acquire(), pool.acquire()];
      for (const id of [taken, dead, moved]) kit.adopt(owner, id);
      pool.release(taken);
      await engine.advance(STEP);
      kit.adopt(other, moved);
      const children = kit.handles.get(owner);
      // In a chunk loop the destroyed child is alive until the loop ends: it still warns.
      const warned = inLoop(engine, () => {
        engine.destroyEntity(dead);
        return [taken, dead, moved, taken].map((id) => {
          warns.length = 0;
          children?.detach(place(id));
          return warns.length;
        });
      });
      const due = __GWEN_DEV__ ? [0, 1, 1, 1] : [0, 0, 0, 0];
      expect([warned, children?.all.size]).toEqual([due, 0]);
    }));

  it("lets the next life of a released child be adopted", async () => {
    for (const from of ["outside", "pool:release"] as const) {
      await withEngine(async ({ engine, warns }) => {
        const kit = await parents(engine);
        const { pool, releases, handles } = await childPool(engine);
        const first = kit.spawn();
        const second = kit.spawn();
        const child = pool.acquire();
        kit.adopt(first, child);
        let again: EntityId | undefined;
        let refused: unknown = "not taken";
        const take = (): void => {
          again = pool.acquire();
          const own = handles.get(again);
          // The first parent is no ancestor of this life, so this life may adopt it.
          refused = thrownBy(() => own?.adopt(place(first)));
          own?.detach(place(first));
          kit.adopt(second, again);
        };
        if (from === "pool:release") {
          // Once: the release by the second parent must not take the slot again.
          const off = pool.hooks.hook("pool:release", () => {
            off();
            take();
          });
        }
        pool.release(child);
        await engine.advance(STEP);
        if (from === "outside") take();
        const transfers = warns.map((entry) => entry.message);
        const active = pool.stats().active;
        engine.destroyEntity(second);
        expect([from, refused, again, transfers, active, releases, pool.stats().active]).toEqual([
          from,
          undefined,
          child,
          [],
          1,
          [child, child],
          0,
        ]);
      });
    }
  });
});
