/** On real wasm, reading the api of an actor whose factory waits for an open chunk loop throws. */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenPlugin } from "../../src/engine/engine-types";
import type { GwenEngine } from "../../src/engine/types/engine";
import {
  defineActor,
  definePrefab,
  useActor,
  useChildren,
  type ChildrenHandle,
} from "../../src/actor/index";
import { defineLayout } from "../../src/actor/runtime/define-layout.js";
import { placeActor } from "../../src/actor/runtime/place.js";
import type { PlaceHandle } from "../../src/actor/runtime/types.js";
import { useActorQuery } from "../../src/actor/runtime/use-actor-query.js";
import { useLayout } from "../../src/actor/runtime/use-layout.js";
import { useQuery } from "../../src/system/index";
import { GwenActorError } from "../../src/core/error-classes/actor";
import { createRealEngine } from "./harness.js";

const PENDING = "CORE:ACTOR_SPAWN_PENDING";
const HINT =
  "The factory runs when the outermost chunk loop closes. Read the api after the loop; moveTo() and despawn() work before.";

const Marker = defineComponent({
  name: "ApiPendingMarker",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const Body = defineComponent({
  name: "ApiPendingBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

interface Pinger {
  ping(): string;
}

/** An actor named `"Wolf"` whose api answers `ping()` with `"pong"`. */
const Wolf = defineActor("Wolf", prefab, (): Pinger => ({ ping: () => "pong" }));

/** An actor whose factory throws `"child boom"`. */
const Boom = defineActor(prefab, (): Pinger => {
  throw new Error("child boom");
});

/** What `body` returned and threw inside the loop, and what the end of the loop threw. */
interface LoopRun<T> {
  inside: T | undefined;
  thrown: unknown;
  leave: unknown;
}

/** Open one chunk loop on `engine`, run `body` in it, then close the loop. */
function inOpenLoop<T>(engine: GwenEngine, body: () => T): LoopRun<T> {
  engine.addComponent(engine.createEntity(), Marker, { x: 0 });
  const query = engine.run(() => useQuery([Marker]));
  const run: LoopRun<T> = { inside: undefined, thrown: undefined, leave: undefined };
  try {
    for (const _chunk of query) {
      try {
        run.inside = body();
      } catch (error) {
        run.thrown = error;
      }
      break;
    }
  } catch (error) {
    run.leave = error;
  }
  return run;
}

function codeOf(error: unknown): unknown {
  if (error === undefined) return undefined;
  if (typeof error === "object" && error !== null && "code" in error) return error.code;
  return String(error);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "";
}

/** The value `read` returned, or the code of what it threw. */
interface Read<T> {
  value: T | undefined;
  code: unknown;
}

function readOrCode<T>(read: () => T): Read<T> {
  try {
    return { value: read(), code: undefined };
  } catch (error) {
    return { value: undefined, code: codeOf(error) };
  }
}

/** The error `read` threw, or `undefined`. */
function thrownBy(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error;
  }
  return undefined;
}

function defined<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing value");
  return value;
}

/** Build a real engine, run `body` on it, then dispose the engine. */
async function withEngine(body: (engine: GwenEngine) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(handle.engine);
  } finally {
    await handle.dispose();
  }
}

async function install(engine: GwenEngine, ...defs: { readonly _plugin: GwenPlugin }[]) {
  for (const def of defs) await engine.use(def._plugin);
}

/** Spawn an actor outside any loop and return the `useChildren()` handle of its factory. */
async function parentKids(engine: GwenEngine): Promise<ChildrenHandle> {
  let kids: ChildrenHandle | undefined;
  const Parent = defineActor(prefab, () => {
    kids = useChildren();
    return {};
  });
  await install(engine, Parent, Wolf, Boom);
  engine.run(() => useActor(Parent).spawn());
  return defined(kids);
}

describe("an actor api read inside a chunk loop", () => {
  it("the api of a placeActor handle throws CORE:ACTOR_SPAWN_PENDING while the loop is open", () =>
    withEngine(async (engine) => {
      await install(engine, Wolf);
      let apiCode: unknown;
      const layout = engine.run(() =>
        useLayout(
          defineLayout(() => {
            const wolf: PlaceHandle<Pinger> = placeActor(Wolf, { at: [0, 0] });
            apiCode = readOrCode(() => wolf.api).code;
            return { wolf };
          }),
          { lazy: true },
        ),
      );
      let loading: Promise<void> = Promise.resolve();
      const run = inOpenLoop(engine, () => {
        loading = layout.load();
      });
      let rejection: unknown;
      await loading.catch((error: unknown) => {
        rejection = error;
      });
      const loadCode = codeOf(rejection ?? run.thrown ?? run.leave);
      expect([loadCode, apiCode]).toEqual([undefined, PENDING]);
    }));

  it("the api of a useChildren().add handle throws CORE:ACTOR_SPAWN_PENDING while the loop is open", () =>
    withEngine(async (engine) => {
      const kids = await parentKids(engine);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const child = kids.add(Wolf);
          return readOrCode(() => child.api).code;
        }),
      );
      expect(run.inside).toBe(PENDING);
    }));

  it("the error names the actor and the fix", () =>
    withEngine(async (engine) => {
      const kids = await parentKids(engine);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const child = kids.add(Wolf);
          return thrownBy(() => child.api);
        }),
      );
      const error = run.inside;
      const hint = error instanceof GwenActorError ? error.hint : "not a GwenActorError";
      expect(messageOf(error)).toContain('"Wolf"');
      expect(hint).toBe(__GWEN_DEV__ ? HINT : undefined);
    }));

  it("a despawned child is no longer pending: its api reads undefined", () =>
    withEngine(async (engine) => {
      const kids = await parentKids(engine);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const child = kids.add(Wolf);
          const before = readOrCode(() => child.api).code;
          child.despawn();
          return { before, child };
        }),
      );
      const { before, child } = defined(run.inside);
      expect([before, readOrCode(() => child.api)]).toEqual([
        PENDING,
        { value: undefined, code: undefined },
      ]);
    }));

  it("a child whose deferred factory threw reads undefined once the loop ended", () =>
    withEngine(async (engine) => {
      const kids = await parentKids(engine);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const child = kids.add(Boom);
          return { inLoop: readOrCode(() => child.api).code, child };
        }),
      );
      const { inLoop, child } = defined(run.inside);
      expect([inLoop, messageOf(run.leave), readOrCode(() => child.api)]).toEqual([
        PENDING,
        "child boom",
        { value: undefined, code: undefined },
      ]);
    }));

  it("a handle method call through useActor throws CORE:ACTOR_SPAWN_PENDING while the instance waits, get() reads undefined", () =>
    withEngine(async (engine) => {
      await install(engine, Wolf);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const actor = useActor(Wolf);
          actor.spawn();
          return [actor.get(), readOrCode(() => actor.ping()).code];
        }),
      );
      expect(run.inside).toEqual([undefined, PENDING]);
    }));

  it("getAll and the iterator throw CORE:ACTOR_SPAWN_PENDING while an instance waits", () =>
    withEngine(async (engine) => {
      await install(engine, Wolf);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const actor = useActor(Wolf);
          actor.spawn();
          return [readOrCode(() => actor.getAll()).code, readOrCode(() => [...actor]).code];
        }),
      );
      expect(run.inside).toEqual([PENDING, PENDING]);
    }));

  it("useActorQuery throws CORE:ACTOR_SPAWN_PENDING for an instance that waits", () =>
    withEngine(async (engine) => {
      await install(engine, Wolf);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const id = useActor(Wolf).spawn();
          return readOrCode(() => [...useActorQuery(Wolf, [{ id }])]).code;
        }),
      );
      expect(run.inside).toBe(PENDING);
    }));
  it("a deferred factory that lists its own actor with getAll does not see itself or a later sibling", () =>
    withEngine(async (engine) => {
      const seen: number[][] = [];
      const Lister = defineActor(prefab, (): Pinger => {
        const all = useActor(Lister);
        seen.push([all.getAll().length, [...all].length]);
        return { ping: () => "pong" };
      });
      await install(engine, Lister);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const actor = useActor(Lister);
          actor.spawn();
          actor.spawn();
        }),
      );
      expect([seen, codeOf(run.thrown ?? run.leave)]).toEqual([
        [
          [0, 0],
          [1, 1],
        ],
        undefined,
      ]);
    }));

  it("useActorQuery in a deferred factory skips a sibling that waits", () =>
    withEngine(async (engine) => {
      let second: EntityId | undefined;
      let walked: number | undefined;
      const Scout = defineActor(prefab, (): Pinger => {
        if (second !== undefined && walked === undefined) {
          walked = [...useActorQuery(Scout, [{ id: second }])].length;
        }
        return { ping: () => "pong" };
      });
      await install(engine, Scout);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const actor = useActor(Scout);
          actor.spawn();
          second = actor.spawn();
        }),
      );
      expect([walked, codeOf(run.thrown ?? run.leave)]).toEqual([0, undefined]);
    }));

  it("a method taken from useActor inside the loop and called after it reaches the live instance", () =>
    withEngine(async (engine) => {
      await install(engine, Wolf);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const actor = useActor(Wolf);
          actor.spawn();
          return { ping: actor.ping, inLoop: readOrCode(() => actor.ping()).code };
        }),
      );
      const { ping, inLoop } = defined(run.inside);
      expect([inLoop, readOrCode(() => ping())]).toEqual([
        PENDING,
        { value: "pong", code: undefined },
      ]);
    }));

  it("a pending instance on one engine does not make getAll of another engine throw", () =>
    withEngine((a) =>
      withEngine(async (b) => {
        await install(a, Wolf);
        await install(b, Wolf);
        const onB = b.run(() => useActor(Wolf));
        onB.spawn();
        const run = inOpenLoop(a, () =>
          a.run(() => {
            const onA = useActor(Wolf);
            onA.spawn();
            return [readOrCode(() => onA.getAll()).code, onB.getAll().map((w) => w.ping())];
          }),
        );
        expect(run.inside).toEqual([PENDING, ["pong"]]);
      }),
    ));

  it("a nested loop keeps the api pending until the outermost loop closes", () =>
    withEngine(async (engine) => {
      const kids = await parentKids(engine);
      let child: PlaceHandle<Pinger> | undefined;
      const run = inOpenLoop(engine, () => {
        const inner = inOpenLoop(engine, () =>
          engine.run(() => {
            child = kids.add(Wolf);
          }),
        );
        return [codeOf(inner.thrown ?? inner.leave), readOrCode(() => defined(child).api).code];
      });
      expect([run.inside, codeOf(run.leave), readOrCode(() => defined(child).api.ping())]).toEqual([
        [undefined, PENDING],
        undefined,
        { value: "pong", code: undefined },
      ]);
    }));
});
