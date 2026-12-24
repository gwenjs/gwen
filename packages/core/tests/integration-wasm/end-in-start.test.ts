/** On real wasm, an actor that ends while it starts stops there and leaves nothing. */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { onCleanup, useEngine } from "../../src/index";
import { onUpdate, useQuery } from "../../src/system/index";
import { actorTablesFor } from "../../src/actor/runtime/actor-context";
import { createDisposable } from "../../src/disposable.js";
import {
  defineActor,
  defineActorPool,
  defineLayout,
  definePrefab,
  onDestroy,
  onFactoryEnd,
  onStart,
  placeActor,
  useActor,
  useActorPool,
  useActorQuery,
  useChildren,
  useEntityId,
  useLayout,
} from "../../src/actor/index";
import type { ChildrenHandle, PlaceHandle } from "../../src/actor/index";
import { createRealEngine } from "./harness.js";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "end-in-start:ask": (id: bigint) => void;
  }
}

const STEP = 1 / 60;
const Body = defineComponent({
  name: "EndInStartBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const Mark = defineComponent({
  name: "EndInStartMark",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
const boom = new Error("boom");
const fail = (): never => {
  throw boom;
};

/** The two ways an actor is ended. */
const WAYS = ["despawn", "destroyEntity"] as const;
type Way = (typeof WAYS)[number];
const PATHS = ["sync", "loop"] as const;
type Path = (typeof PATHS)[number];
/** What the end returns on a live actor. */
const FIRST = { despawn: undefined, destroyEntity: true } as const;

/** The callbacks of one actor. */
type On = Partial<Record<"factory" | "end" | "start", (self: EntityId) => void>>;

/** What `onDestroy` then `onCleanup` log, the entity alive. */
const ended = (name: string): string[] => [
  `${name} destroy early true`,
  `${name} destroy late true`,
  `${name} cleanup late true`,
  `${name} cleanup early true`,
];

/**
 * An actor that logs each of its callbacks. `on.factory` runs in the middle of the factory,
 * `on.end` in the first `onFactoryEnd`, `on.start` in the first `onStart`.
 */
function logged(log: string[], name: string, on: On = {}) {
  return defineActor(name, prefab, () => {
    const self = useEntityId();
    const engine = useEngine();
    const say = (label: string) => () => void log.push(`${name} ${label} ${engine.isAlive(self)}`);
    onDestroy(say("destroy early"));
    onCleanup(say("cleanup early"));
    onFactoryEnd(() => {
      log.push(`${name} end1`);
      on.end?.(self);
    });
    onFactoryEnd(() => void log.push(`${name} end2`));
    onStart(() => {
      log.push(`${name} start1`);
      on.start?.(self);
    });
    onStart(() => void log.push(`${name} start2`));
    onUpdate(() => void log.push(`${name} tick`));
    on.factory?.(self);
    onDestroy(say("destroy late"));
    onCleanup(say("cleanup late"));
    return {};
  });
}

/** End `id` by `way`, and return what the call returned. */
function end(
  engine: GwenEngine,
  way: Way,
  actor: { readonly _plugin: { despawn(id: EntityId): void } },
  id: EntityId,
): unknown {
  return way === "despawn" ? actor._plugin.despawn(id) : engine.destroyEntity(id);
}

/** Build a real engine, run `body` on it, then dispose the engine. */
async function withEngine(body: (engine: GwenEngine) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    await body(handle.engine);
  } finally {
    await handle.dispose();
  }
}

/** `[actors, instances, owners, poolRelease]` of the actor tables of `engine`. */
const sizes = (engine: GwenEngine): number[] => {
  const { actors, instances, owners, poolRelease } = actorTablesFor(engine);
  return [actors.size, instances.size, owners.size, poolRelease.size];
};
const EMPTY = [0, 0, 0, 0];

/** `count()` and `get()` of `actor`: what its listing holds. */
const listed = (engine: GwenEngine, actor: ReturnType<typeof logged>): unknown[] =>
  engine.run(() => [useActor(actor).count(), useActor(actor).get()]);
const NOT_LISTED = [0, undefined];

/** What `fn` returns, or what it throws. */
function attempt(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (error) {
    return error;
  }
}

/** Run `body` as it is, or inside a chunk loop that closes with no current engine. */
function on<T>(path: Path, engine: GwenEngine, body: () => T): T | undefined {
  if (path === "sync") return engine.run(body);
  engine.addComponent(engine.createEntity(), Mark, { x: 0 });
  let out: T | undefined;
  for (const _chunk of engine.run(() => useQuery([Mark]))) out ??= engine.run(body);
  return out;
}

/** `body` for each way and path, each on a fresh engine. */
async function each(
  body: (engine: GwenEngine, way: Way, path: Path) => Promise<void>,
  paths: readonly Path[] = PATHS,
): Promise<void> {
  for (const way of WAYS) {
    for (const path of paths) await withEngine((engine) => body(engine, way, path));
  }
}

describe("an actor that ends while it starts", () => {
  it("request in a factory", () =>
    each(async (engine, way, path) => {
      const log: string[] = [];
      let kid: EntityId | undefined;
      let got: unknown = "not asked";
      const Kid = defineActor(prefab, () => onDestroy(() => void log.push("kid destroy")));
      const Actor = logged(log, "actor", {
        factory: (self) => {
          kid = useChildren().add(Kid).entityId;
          got = end(engine, way, Actor, self);
          log.push(`after ${engine.isAlive(self)}`);
        },
      });
      await engine.use(Kid._plugin);
      await engine.use(Actor._plugin);
      const id = on(path, engine, () => Actor._plugin.spawn());
      await engine.advance(STEP);
      // In a loop the child still waits for its factory when the actor ends.
      const child = path === "sync" ? ["kid destroy"] : [];
      expect([
        got,
        log,
        typeof id,
        id !== undefined && engine.isAlive(id),
        kid !== undefined && engine.isAlive(kid),
        sizes(engine),
        listed(engine, Actor),
      ]).toEqual([
        FIRST[way],
        ["after true", ...child, ...ended("actor")],
        "bigint",
        false,
        false,
        EMPTY,
        NOT_LISTED,
      ]);
    }));

  it("second request or throw", () =>
    each(async (engine, way, path) => {
      const log: string[] = [];
      const got: unknown[] = [];
      let throws = false;
      const Actor = logged(log, "actor", {
        factory: (self) => {
          got.push(end(engine, way, Actor, self));
          got.push(engine.destroyEntity(self), Actor._plugin.despawn(self));
          if (throws) throw boom;
        },
      });
      await engine.use(Actor._plugin);
      const twice = attempt(() => void on(path, engine, () => Actor._plugin.spawn()));
      expect([twice, got, log]).toEqual([
        undefined,
        [FIRST[way], false, undefined],
        ended("actor"),
      ]);
      throws = true;
      log.length = 0;
      const thrown = attempt(() => void on(path, engine, () => Actor._plugin.spawn()));
      // The factory threw before it registered its late callbacks.
      const early = ["actor destroy early true", "actor cleanup early true"];
      expect([thrown, log, sizes(engine)]).toEqual([boom, early, EMPTY]);
    }));

  it("end in a callback", async () => {
    const before = {
      end: ["actor end1"],
      start: ["actor end1", "actor end2", "actor start1"],
    };
    for (const at of ["end", "start"] as const) {
      await each(async (engine, way, path) => {
        const log: string[] = [];
        let got: unknown = "not asked";
        const Actor = logged(log, "actor", {
          [at]: (self: EntityId) => {
            got = end(engine, way, Actor, self);
          },
        });
        await engine.use(Actor._plugin);
        const id = on(path, engine, () => Actor._plugin.spawn());
        await engine.advance(STEP);
        expect([got, log, id !== undefined && engine.isAlive(id), sizes(engine)]).toEqual([
          FIRST[way],
          [...before[at], ...ended("actor")],
          false,
          EMPTY,
        ]);
        expect(listed(engine, Actor)).toEqual(NOT_LISTED);
      });
    }
  });

  it("end by other code", async () => {
    // A game event handler, and the `entity:spawn` handler of another entity.
    for (const from of ["end-in-start:ask", "entity:spawn"] as const) {
      await each(
        async (engine, way) => {
          const log: string[] = [];
          let self: EntityId | undefined;
          const Actor = logged(log, "actor", {
            factory: (id) => {
              self = id;
              if (from === "entity:spawn") engine.createEntity();
              else void engine.hooks.callHook("end-in-start:ask", id);
              log.push(`after ${engine.isAlive(id)}`);
            },
          });
          await engine.use(Actor._plugin);
          const ask = (): void => {
            if (self !== undefined) end(engine, way, Actor, self);
          };
          engine.hooks.hook("end-in-start:ask", ask);
          engine.hooks.hook("entity:spawn", (id) => {
            if (from === "entity:spawn" && id !== self) ask();
          });
          engine.run(() => Actor._plugin.spawn());
          expect([log, sizes(engine)]).toEqual([["after true", ...ended("actor")], EMPTY]);
        },
        ["sync"],
      );
    }
  });

  it("end by a parent or a child", async () => {
    // A child ends its parent from its factory: a request, and the child goes with the parent.
    await each(async (engine, way, path) => {
      const log: string[] = [];
      let parent: EntityId | undefined;
      let kid: EntityId | undefined;
      const Kid = defineActor(prefab, () => {
        if (parent !== undefined) end(engine, way, Parent, parent);
        return {};
      });
      const Parent = logged(log, "parent", {
        factory: (self) => {
          parent = self;
          kid = useChildren().add(Kid).entityId;
        },
      });
      await engine.use(Kid._plugin);
      await engine.use(Parent._plugin);
      on(path, engine, () => Parent._plugin.spawn());
      const starts = log.filter((line) => line.includes("start"));
      expect([starts, kid !== undefined && engine.isAlive(kid), sizes(engine)]).toEqual([
        path === "sync" ? [] : ["parent start1", "parent start2"],
        false,
        EMPTY,
      ]);
    });
    // A child ends its parent while the parent's `onStart` adds it: the child goes too.
    await each(
      async (engine, way) => {
        const log: string[] = [];
        let parent: EntityId | undefined;
        let kid: EntityId | undefined;
        const Kid = logged(log, "kid", {
          start: () => {
            if (parent !== undefined) end(engine, way, Parent, parent);
          },
        });
        const kids: ChildrenHandle[] = [];
        const Parent = logged(log, "parent", {
          factory: () => void kids.push(useChildren()),
          start: (self) => {
            parent = self;
            kid = kids[0]?.add(Kid).entityId;
          },
        });
        await engine.use(Kid._plugin);
        await engine.use(Parent._plugin);
        engine.run(() => Parent._plugin.spawn());
        const after = log.slice(log.indexOf("kid start1") + 1);
        expect([after, kid !== undefined && engine.isAlive(kid), sizes(engine)]).toEqual([
          [...ended("parent"), "kid start2", ...ended("kid")],
          false,
          EMPTY,
        ]);
      },
      ["sync"],
    );
    // A parent ends the child it owns while the child starts, through its handle.
    for (const at of ["factory", "start"] as const) {
      await each(
        async (engine, way) => {
          const log: string[] = [];
          let handle: PlaceHandle<object> | undefined;
          const Kid = logged(log, "kid", {
            [at]: () => {
              if (way === "despawn") handle?.despawn();
              else if (handle !== undefined) engine.destroyEntity(handle.entityId);
            },
          });
          const kids: ChildrenHandle[] = [];
          const Parent = defineActor(prefab, () => {
            kids.push(useChildren());
            return {};
          });
          await engine.use(Kid._plugin);
          await engine.use(Parent._plugin);
          engine.run(() => Parent._plugin.spawn());
          on("loop", engine, () => void (handle = kids[0]?.add(Kid)));
          const before = at === "factory" ? [] : ["kid end1", "kid end2", "kid start1"];
          expect([log, sizes(engine)]).toEqual([
            [...before, ...ended("kid")],
            [1, 1, 0, 0],
          ]);
        },
        ["loop"],
      );
    }
  });

  it("nothing owned after the end", () =>
    each(async (engine, way, path) => {
      const Other = defineActor(prefab, () => ({}));
      await engine.use(Other._plugin);
      const entityId = engine.run(() => Other._plugin.spawn());
      const kids: ChildrenHandle[] = [];
      const owned: (Set<EntityId> | undefined)[] = [];
      let born: EntityId | undefined;
      const Actor = logged([], "actor", {
        factory: (self) => {
          const children = useChildren();
          kids.push(children);
          owned.push(actorTablesFor(engine).instances.get(self)?._children);
          onDestroy(() => void (born = children.add(Other).entityId));
        },
        start: (self) => {
          end(engine, way, Actor, self);
          kids[0]?.adopt({ entityId, api: undefined, moveTo: () => {}, despawn: () => {} });
        },
      });
      await engine.use(Actor._plugin);
      on(path, engine, () => Actor._plugin.spawn());
      expect([
        sizes(engine),
        owned[0]?.size,
        kids[0]?.all.size,
        born !== undefined && engine.isAlive(born),
        engine.isAlive(entityId),
      ]).toEqual([[2, 2, 0, 0], 0, 0, true, true]);
    }));

  it("spawn callers", async () => {
    for (const at of ["factory", "start"] as const) {
      // `useChildren().add`.
      await each(
        async (engine, way) => {
          const Kid = logged([], "kid", {
            [at]: (self: EntityId) => void end(engine, way, Kid, self),
          });
          const handles: PlaceHandle<object>[] = [];
          const kids: ChildrenHandle[] = [];
          const owned: (Set<EntityId> | undefined)[] = [];
          const Parent = defineActor(prefab, () => {
            const self = useEntityId();
            const children = useChildren();
            kids.push(children);
            owned.push(actorTablesFor(engine).instances.get(self)?._children);
            handles.push(children.add(Kid));
            return {};
          });
          await engine.use(Kid._plugin);
          await engine.use(Parent._plugin);
          engine.run(() => Parent._plugin.spawn());
          expect([
            sizes(engine),
            owned[0]?.size,
            kids[0]?.all.size,
            attempt(() => handles[0]?.despawn()),
          ]).toEqual([[1, 1, 0, 0], 0, 0, undefined]);
        },
        ["sync"],
      );
      // `placeActor`.
      await each(
        async (engine, way) => {
          const Actor = logged([], "actor", {
            [at]: (self: EntityId) => void end(engine, way, Actor, self),
          });
          await engine.use(Actor._plugin);
          const layout = defineLayout(() => ({ one: placeActor(Actor) }));
          const handle = engine.run(() => useLayout(layout, { lazy: true }));
          await handle.load();
          const id = handle.refs.one.entityId;
          expect([engine.isAlive(id), sizes(engine)]).toEqual([false, EMPTY]);
          await handle.dispose();
        },
        ["sync"],
      );
      // `useActor().spawn` and `spawnOnce`, through a handle that a scope owns.
      await each(
        async (engine, way) => {
          let ends = true;
          const Actor = logged([], "actor", {
            [at]: (self: EntityId) => {
              if (ends) end(engine, way, Actor, self);
            },
          });
          const held: { spawn(): EntityId; spawnOnce(): EntityId; count(): number }[] = [];
          const Host = defineActor(prefab, () => {
            held.push(useActor(Actor));
            return {};
          });
          await engine.use(Actor._plugin);
          await engine.use(Host._plugin);
          engine.run(() => Host._plugin.spawn());
          const owned = (): number[] =>
            [...actorTablesFor(engine).ownedSets].map((set) => set.size);
          held[0]?.spawn();
          const first = held[0]?.spawnOnce();
          const none = [held[0]?.count(), owned(), sizes(engine)];
          ends = false;
          const next = held[0]?.spawnOnce();
          expect([none, next !== first, next !== undefined && engine.isAlive(next)]).toEqual([
            // The owned sets are listed in dev only.
            [0, __GWEN_DEV__ ? [0] : [], [1, 1, 0, 0]],
            true,
            true,
          ]);
        },
        ["sync"],
      );
    }
  });

  it("pooled actor", async () => {
    for (const at of ["factory", "start"] as const) {
      await each(async (engine, way, path) => {
        let ends = true;
        const events: string[] = [];
        const Actor = logged([], "actor", {
          [at]: (self: EntityId) => {
            if (ends) end(engine, way, Actor, self);
          },
        });
        await engine.use(Actor._plugin);
        const Pool = defineActorPool(Actor, { size: 1 });
        await engine.use(Pool.plugin);
        const pool = engine.run(() => useActorPool(Pool));
        pool.hooks.hook("pool:acquire", () => void events.push("pool:acquire"));
        const counts = (): number[] => {
          const { active, available, acquireCount } = pool.stats();
          return [active, available, acquireCount];
        };
        const dead = on(path, engine, () => pool.acquire());
        expect([
          typeof dead,
          dead !== undefined && engine.isAlive(dead),
          events,
          counts(),
          sizes(engine),
        ]).toEqual(["bigint", false, [], [0, 0, 0], EMPTY]);
        ends = false;
        const next = attempt(() => on(path, engine, () => pool.acquire()));
        expect([typeof next, events, counts()]).toEqual(["bigint", ["pool:acquire"], [1, 0, 1]]);
      });
    }
  });

  it("cleanup throws", async () => {
    for (const at of ["factory", "start"] as const) {
      await each(async (engine, way, path) => {
        const log: string[] = [];
        const Actor = logged(log, "actor", {
          factory: (self) => {
            onCleanup(fail);
            if (at === "factory") end(engine, way, Actor, self);
          },
          start: (self) => {
            if (at === "start") end(engine, way, Actor, self);
          },
        });
        await engine.use(Actor._plugin);
        const thrown = attempt(() => void on(path, engine, () => Actor._plugin.spawn()));
        const starts = log.filter((line) => line.includes("start")).length;
        expect([thrown, starts, sizes(engine)]).toEqual([boom, at === "start" ? 1 : 0, EMPTY]);
      });
    }
  });

  it("two engines", async () => {
    for (const at of ["factory", "start"] as const) {
      for (const way of WAYS) {
        for (const path of PATHS) {
          await withEngine((first) =>
            withEngine(async (second) => {
              const log: string[] = [];
              let armed = false;
              let kid: EntityId | undefined;
              const Kid = defineActor(prefab, () => ({}));
              const act = (self: EntityId) => {
                if (armed) end(first, way, Actor, self);
              };
              const Actor = logged(log, "actor", {
                factory: (self) => {
                  kid = useChildren().add(Kid).entityId;
                  if (at === "factory") act(self);
                },
                start: (self) => {
                  if (at === "start") act(self);
                },
              });
              for (const engine of [first, second]) {
                await engine.use(Kid._plugin);
                await engine.use(Actor._plugin);
              }
              const other = second.run(() => Actor._plugin.spawn());
              const otherKid = kid;
              armed = true;
              log.length = 0;
              const id = on(path, first, () => Actor._plugin.spawn());
              expect([
                id,
                log.includes("actor start2"),
                id !== undefined && first.isAlive(id),
                kid !== undefined && first.isAlive(kid),
                sizes(first),
                second.isAlive(other),
                otherKid !== undefined && second.isAlive(otherKid),
                sizes(second),
              ]).toEqual([
                // The loop path takes one entity for its mark, so the ids differ there.
                path === "sync" ? other : id,
                false,
                false,
                false,
                EMPTY,
                true,
                true,
                [2, 2, 1, 0],
              ]);
            }),
          );
        }
      }
    }
  });

  it("dead id during engine stop", () =>
    each(async (engine, way, path) => {
      let ends = false;
      const Actor = logged([], "actor", {
        start: (self) => {
          if (ends) end(engine, way, Actor, self);
        },
      });
      await engine.use(Actor._plugin);
      const ids: EntityId[] = [];
      const late: unknown[] = [];
      // Added before the first spawn: the stop disposes the actor tables first, the listing after.
      const despawnAll = () => ids.map((id) => attempt(() => Actor._plugin.despawn(id)));
      engine.disposables.add(
        "late-despawn",
        createDisposable(() => void late.push(...despawnAll())),
      );
      // One id ends by a despawn after its start, the other while it starts.
      for (const inStart of [false, true]) {
        ends = inStart;
        const id = on(path, engine, () => Actor._plugin.spawn());
        if (id !== undefined) ids.push(id);
        if (id !== undefined && !inStart) engine.run(() => Actor._plugin.despawn(id));
      }
      expect(listed(engine, Actor)).toEqual(NOT_LISTED);
      await engine.stop();
      expect(late).toEqual([undefined, undefined]);
    }));

  it("not listed while it starts", () =>
    each(async (engine, way, path) => {
      const seen: unknown[] = [];
      const read = (self: EntityId): void => {
        const handle = engine.run(() => useActor(Actor));
        engine.run(() => {
          seen.push([
            handle.count(),
            handle.get() !== undefined,
            handle.getAll().length,
            [...handle].length,
            [...useActorQuery(Actor, [{ id: self }])].length,
          ]);
        });
      };
      const Actor = defineActor(prefab, () => {
        const self = useEntityId();
        read(self);
        onFactoryEnd(() => read(self));
        onStart(() => {
          read(self);
          end(engine, way, Actor, self);
        });
        return {};
      });
      await engine.use(Actor._plugin);
      on(path, engine, () => Actor._plugin.spawn());
      const none = [0, false, 0, 0, 0];
      const all = [1, true, 1, 1, 1];
      expect(seen).toEqual(path === "sync" ? [none, none, none] : [[1, false, 0, 0, 0], all, all]);
      expect(sizes(engine)).toEqual(EMPTY);
    }));
});
