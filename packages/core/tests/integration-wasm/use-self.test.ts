/** On real wasm, `useSelf()` ends its own actor, and a pooled child taken back leaves its parent. */
import { describe, expect, it } from "vitest";
import type { AutoImport, GwenKit, GwenLogEntry } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { GwenContextError, onCleanup, unpackEntityId, useEngine } from "../../src/index";
import { onUpdate, useQuery } from "../../src/system/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  onEnable,
  onRelease,
  onReset,
  onStart,
  useActor,
  useActorPool,
  useChildren,
  useEntityId,
  useTransform,
} from "../../src/actor/index";
import type { ChildrenHandle } from "../../src/actor/index";
import type { ActorSelf } from "../../src/actor/runtime/use-self";
import actorModule from "../../src/actor/module.js";
import { startScenes } from "../../src/bootstrap";
import { defineScene, onEnter } from "../../src/scene-entry";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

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

/** `useSelf` of the public entry, by a path the compiler does not follow: a missing export fails. */
async function loadUseSelf(): Promise<() => ActorSelf> {
  const path: string = "../../src/actor/index.js";
  const loaded: unknown = await import(/* @vite-ignore */ path).catch(() => undefined);
  expect(hasUseSelf(loaded), "the actor entry exports useSelf()").toBe(true);
  if (!hasUseSelf(loaded)) throw new Error("no useSelf()");
  return loaded.useSelf;
}

interface Rig {
  readonly engine: GwenEngine;
  readonly handle: RealEngineHandle;
  /** Every `warn` entry of this engine, in order. */
  readonly warns: GwenLogEntry[];
  /** The message of every other entry. */
  readonly others: string[];
  /** Stop the engine and free its WASM bridge. */
  readonly stop: () => Promise<void>;
}

/** Boot a real engine, run `body` on it, then dispose it. */
async function withEngine(body: (rig: Rig) => Promise<void>): Promise<void> {
  const warns: GwenLogEntry[] = [];
  const others: string[] = [];
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: {
      providers: [
        { handle: (e) => void (e.level === "warn" ? warns.push(e) : others.push(e.message)) },
      ],
    },
  });
  try {
    await handle.advance(0, STEP);
    await body({ engine: handle.engine, handle, warns, others, stop: () => handle.dispose() });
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

type Moment = "factory" | "start" | "reset" | "enable" | "update" | "release";

/** One actor and its pool of `size`. `on[moment]` runs at that moment of a life. */
function poolKit(useSelf: () => ActorSelf, name: string, size = 1) {
  const on: Partial<Record<Moment, (self: ActorSelf) => void>> = {};
  const releases: EntityId[] = [];
  const selves = new Map<EntityId, ActorSelf>();
  const Actor = defineActor(name, prefab, () => {
    const self = useSelf();
    selves.set(self.id, self);
    const run = (moment: Moment) => (): void => on[moment]?.(self);
    onStart(run("start"));
    onReset(run("reset"));
    onEnable(run("enable"));
    onUpdate(run("update"));
    onRelease(() => {
      releases.push(self.id);
      on.release?.(self);
    });
    on.factory?.(self);
  });
  const definition = defineActorPool(Actor, { size });
  async function open(engine: GwenEngine) {
    await engine.use(Actor._plugin);
    await engine.use(definition.plugin);
    const pool = engine.run(() => useActorPool(definition));
    const counts = (): number[] => [pool.stats().active, pool.stats().available];
    return { pool, counts };
  }
  const spawn = (engine: GwenEngine): EntityId => engine.run(() => Actor._plugin.spawn());
  const release = (id: EntityId): void => selves.get(id)?.release();
  return { definition, on, releases, open, spawn, release };
}

type Opened = Rig &
  ReturnType<typeof poolKit> &
  Awaited<ReturnType<ReturnType<typeof poolKit>["open"]>> & { useSelf: () => ActorSelf };

/** `body` on a fresh engine with the pool of one kit installed. */
async function withPool(body: (run: Opened) => Promise<void>, size = 1): Promise<void> {
  const useSelf = await loadUseSelf();
  await withEngine(async (rig) => {
    const kit = poolKit(useSelf, "pooled", size);
    await body({ ...rig, ...kit, ...(await kit.open(rig.engine)), useSelf });
  });
}

const selfWarns = (warns: GwenLogEntry[]): string[] =>
  warns.map((entry) => entry.message).filter((message) => message.includes("useSelf"));

/** The exports of the real wasm engine called while `body` runs. */
function wasmCalls(handle: RealEngineHandle, body: () => void): string[] {
  const proto: object = Object.getPrototypeOf(handle.bridge.engine());
  const originals = Object.entries(Object.getOwnPropertyDescriptors(proto));
  const methods = originals.filter(
    ([name, { value }]) => name !== "constructor" && typeof value === "function",
  );
  const called: string[] = [];
  try {
    for (const [name, { value }] of methods) {
      Object.defineProperty(proto, name, {
        value(this: object, ...args: unknown[]): unknown {
          called.push(name);
          return value.apply(this, args);
        },
      });
    }
    body();
  } finally {
    for (const [name, descriptor] of methods) Object.defineProperty(proto, name, descriptor);
  }
  return called;
}

const fail = (): never => {
  throw new Error("boom");
};

describe("useSelf in a pool", () => {
  it("frees a pool of one", async () => {
    const useSelf = await loadUseSelf();
    await withEngine(async ({ engine }) => {
      const Bullet = defineActor("pool-bullet", prefab, () => {
        const self = useSelf();
        const transform = useTransform();
        onUpdate(() => {
          if (transform.world.y < 0) self.release();
        });
      });
      const Bullets = defineActorPool(Bullet, { size: 1 });
      await engine.use(Bullet._plugin);
      await engine.use(Bullets.plugin);
      const pool = engine.run(() => useActorPool(Bullets));
      const first = pool.acquire({ at: [0, -1] });
      await engine.advance(STEP);
      const counts = [pool.stats().active, pool.stats().available];
      expect([counts, pool.acquire({ at: [0, 100] })]).toEqual([[0, 1], first]);
    });
  });

  it("gives back at frame end from every moment", async () => {
    for (const at of ["factory", "start", "reset", "enable", "update"] as const) {
      await withPool(async ({ engine, pool, counts, on, releases }) => {
        if (at === "reset" || at === "enable") {
          pool.release(pool.acquire());
          await engine.advance(STEP);
          releases.length = 0;
        }
        let during: number[] | undefined;
        on[at] = (self) => {
          self.release();
          if (at === "update") during = counts();
        };
        const id = pool.acquire();
        const before = at === "update" ? undefined : counts();
        await engine.advance(STEP);
        const got = [at, before ?? during, counts(), releases, engine.isAlive(id)];
        expect(got).toEqual([at, [1, 0], [0, 1], [id], true]);
      });
    }
  });

  it("gives every row of a chunk loop back once", () =>
    withPool(async ({ engine, pool, counts, release, releases }) => {
      const ids = [pool.acquire(), pool.acquire(), pool.acquire()];
      const rows: EntityId[] = [];
      for (const chunk of engine.run(() => useQuery([Body]))) {
        for (let i = 0; i < chunk.count; i += 1) {
          rows.push(chunk.entityId(i));
          release(chunk.entityId(i));
        }
      }
      await engine.advance(STEP);
      expect([rows, releases, counts()]).toEqual([ids, ids, [0, 3]]);
    }, 4));

  it("gives back an actor acquired in a chunk loop", async () => {
    for (const at of ["factory", "start"] as const) {
      await withPool(async ({ engine, pool, counts, on, releases }) => {
        on[at] = (self) => self.release();
        const id = inLoop(engine, () => pool.acquire());
        const before = counts();
        await engine.advance(STEP);
        expect([at, before, counts(), releases]).toEqual([at, [1, 0], [0, 1], [id]]);
      });
    }
  });

  it("keeps each rule when starts nest", async () => {
    // A plain actor spawned while a pooled one starts ends at once, and the pooled one goes back.
    for (const at of ["factory", "start"] as const) {
      for (const same of [false, true]) {
        await withPool(async ({ engine, pool, counts, on, spawn, useSelf }) => {
          const Plain = defineActor("plain-inner", prefab, () => {
            const self = useSelf();
            if (at === "factory") self.release();
            else onStart(() => self.release());
          });
          await engine.use(Plain._plugin);
          let inner: EntityId | undefined;
          let nested = false;
          on[at] = (self) => {
            if (!nested) {
              nested = true;
              inner = same ? spawn(engine) : Plain._plugin.spawn();
            }
            self.release();
          };
          pool.acquire();
          const alive = inner !== undefined && engine.isAlive(inner);
          const before = counts();
          await engine.advance(STEP);
          const got = [at, same, typeof inner, alive, before, counts()];
          expect(got).toEqual([at, same, "bigint", false, [1, 0], [0, 1]]);
        });
      }
    }
    // A pooled one acquired in the factory of a plain one goes back.
    await withPool(async ({ engine, pool, counts, on }) => {
      const Host = defineActor("plain-host", prefab, () => void pool.acquire());
      await engine.use(Host._plugin);
      on.factory = (self) => self.release();
      const host = engine.run(() => Host._plugin.spawn());
      await engine.advance(STEP);
      expect([counts(), engine.isAlive(host)]).toEqual([[0, 1], true]);
    });
  });

  it("leaves no pool behind a failed acquire", async () => {
    // The prefab `init` throws, then a wrapper `spawn` throws before the spawn of the actor.
    for (const how of ["init", "spawn"] as const) {
      await withPool(async ({ engine, pool, counts, on, useSelf }) => {
        const failing = definePrefab([{ def: Body, defaults: { x: 0 } }], {
          init: () => void (how === "init" && fail()),
        });
        const Broken = defineActor("pool-broken", failing, () => {});
        const wrapped = { ...Broken, _plugin: { ...Broken._plugin, spawn: fail } };
        const definition = defineActorPool(how === "init" ? Broken : wrapped, { size: 1 });
        const Plain = defineActor("plain-after", prefab, () => useSelf().release());
        await engine.use(Broken._plugin);
        await engine.use(definition.plugin);
        await engine.use(Plain._plugin);
        const broken = engine.run(() => useActorPool(definition));
        const thrown = thrownBy(() => broken.acquire());
        const plain = engine.run(() => Plain._plugin.spawn());
        const alive = engine.isAlive(plain);
        on.factory = (self) => self.release();
        pool.acquire();
        await engine.advance(STEP);
        const message = thrown instanceof Error ? thrown.message : thrown;
        expect([how, message, alive, counts()]).toEqual([how, "boom", false, [0, 1]]);
      });
    }
  });

  it("counts two calls once and releases the next life", () =>
    withPool(async ({ engine, pool, counts, on, release, releases, warns }) => {
      on.release = (self) => self.release();
      const id = pool.acquire();
      release(id);
      release(id);
      await engine.advance(STEP);
      const first = counts();
      const next = pool.acquire();
      await engine.advance(STEP);
      const kept = counts();
      release(id);
      await engine.advance(STEP);
      expect([first, next, kept, counts()]).toEqual([[0, 1], id, [1, 0], [0, 1]]);
      expect([releases, selfWarns(warns)]).toEqual([[id, id], []]);
    }));

  it("releases a life acquired in the same frame", () =>
    withPool(async ({ engine, pool, counts, release, releases }) => {
      const family = await parents(engine);
      const owner = family.spawn();
      const id = pool.acquire();
      family.adopt(owner, id);
      release(id);
      // The parent ends that life: its pool takes the child back at once.
      engine.destroyEntity(owner);
      const next = pool.acquire();
      release(next);
      const before = counts();
      await engine.advance(STEP);
      expect([next, before, counts(), releases]).toEqual([id, [1, 0], [0, 1], [id, id]]);
    }));

  it("ends the actor once its pool is removed", async () => {
    await withPool(async ({ engine, pool, counts, definition, release, warns }) => {
      const [waits, awake, old] = [pool.acquire(), pool.acquire(), pool.acquire()];
      const [asleep, leaving, kept] = [pool.acquire(), pool.acquire(), pool.acquire()];
      // Installed: the pool takes it back at the end of the frame.
      release(waits);
      const installed = [engine.isAlive(waits), counts()];
      pool.release(asleep);
      await engine.advance(STEP);
      // Both pending at the removal: only the actor that asked itself ends.
      release(leaving);
      pool.release(kept);
      await engine.unuse(definition.plugin.name);
      const pending = [engine.isAlive(leaving), engine.isAlive(kept)];
      release(awake);
      release(asleep);
      const removed = [engine.isAlive(awake), engine.isAlive(asleep), selfWarns(warns).length];
      // Its installation is gone, also once the pool is installed again.
      await engine.use(definition.plugin);
      release(old);
      expect([installed, pending, removed, engine.isAlive(old)]).toEqual([
        [true, [6, 0]],
        [false, true],
        [false, true, __GWEN_DEV__ ? 1 : 0],
        false,
      ]);
    }, 6);
    // A cleanup that throws stops no other actor: the first error goes on, the later ones are logged.
    await withPool(async ({ engine, pool, definition, on, release, others }) => {
      on.factory = () => onCleanup(fail);
      const ids = [pool.acquire(), pool.acquire(), pool.acquire()];
      ids.forEach(release);
      await engine.unuse(definition.plugin.name);
      const alive = ids.map((id) => engine.isAlive(id));
      const later = "pool destroy callback threw";
      expect([alive, others.filter((message) => message.includes("threw"))]).toEqual([
        [false, false, false],
        [later, later, "[pool:pooled] teardown threw: boom"],
      ]);
    }, 4);
  });

  it("gives back to the pool of its engine", () =>
    withPool(async (one) => {
      await withEngine(async ({ engine }) => {
        const got: ActorSelf[] = [];
        const kit = poolKit(one.useSelf, "shared", 1);
        kit.on.factory = (self) => void got.push(self);
        const a = await kit.open(one.engine);
        const b = await kit.open(engine);
        a.pool.acquire();
        b.pool.acquire();
        engine.run(() => got[0]?.release());
        await one.engine.advance(STEP);
        await engine.advance(STEP);
        const first = [a.counts(), b.counts()];
        got[1]?.release();
        await engine.advance(STEP);
        expect([...first, b.counts()]).toEqual([
          [0, 1],
          [1, 0],
          [0, 1],
        ]);
        // The slot of the first handle is awake again when its engine stops.
        a.pool.acquire();
        await one.stop();
        expect([thrownBy(() => got[0]?.release()), selfWarns(one.warns)]).toEqual([undefined, []]);
      });
    }));

  it("releases to a pool with no wasm call", () =>
    withPool(async ({ engine, handle, pool, counts, spawn, release }) => {
      const id = pool.acquire();
      const plain = spawn(engine);
      const pooled = wasmCalls(handle, () => release(id));
      await engine.advance(STEP);
      // The probe sees calls: an actor with no pool is destroyed.
      const unpooled = wasmCalls(handle, () => release(plain));
      expect([pooled, unpooled.length > 0, counts()]).toEqual([[], true, [0, 1]]);
    }));
});

const isKit = (value: object): value is GwenKit => "options" in value;

it("exported, auto-imported", async () => {
  await loadUseSelf();
  const rows: AutoImport[] = [];
  const kit = { options: {}, addAutoImports: (added: AutoImport[]) => rows.push(...added) };
  if (!isKit(kit)) return expect.fail("no kit");
  await actorModule.setup({}, kit);
  expect(rows.filter((row) => row.name === "useSelf")).toEqual([
    { name: "useSelf", from: "@gwenjs/core/actor" },
  ]);
});

it("bullets outlive the shooter", async () => {
  const useSelf = await loadUseSelf();
  await withEngine(async ({ engine }) => {
    const shooters: EntityId[] = [];
    const bullets: EntityId[] = [];
    const Bullet = defineActor("shot", prefab, () => {});
    const Bullets = defineActorPool(Bullet, { size: 2 });
    const Shooter = defineActor("shooter", prefab, () => {
      const pool = useActorPool(Bullets);
      const self = useSelf();
      shooters.push(self.id);
      onUpdate(() => {
        bullets.push(pool.acquire());
        self.release();
      });
    });
    const Range = defineScene("range", () => {
      useActorPool(Bullets);
      const shooter = useActor(Shooter);
      onEnter(() => void shooter.spawn());
    });
    await startScenes(engine, (registry) => registry.register(Range), "range");
    await engine.advance(STEP);
    await engine.advance(STEP);
    const { active } = engine.run(() => useActorPool(Bullets)).stats();
    expect([
      shooters.map((id) => engine.isAlive(id)),
      bullets.map((id) => engine.isAlive(id)),
      active,
    ]).toEqual([[false], [true], 1]);
  });
});
