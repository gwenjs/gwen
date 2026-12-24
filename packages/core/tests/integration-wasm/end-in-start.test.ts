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
  definePrefab,
  onDestroy,
  onFactoryEnd,
  onStart,
  useActor,
  useActorQuery,
  useChildren,
  useEntityId,
} from "../../src/actor/index";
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
