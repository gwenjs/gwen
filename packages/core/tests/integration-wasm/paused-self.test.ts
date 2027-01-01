/** On real wasm, a pooled actor that is paused still releases itself: a pause is no release. */
import { describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { GwenLogEntry, IGwenScope } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { GwenEngine } from "../../src/engine/types/engine";
import type { ComponentDef } from "../../src/system/runtime/define-system";
import { onUpdate } from "../../src/system/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  onDisable,
  onEnable,
  onRelease,
  onReset,
  useActorPool,
  useSelf,
} from "../../src/actor/index";
import type { ActorSelf, PrefabDefinition } from "../../src/actor/index";
import { createRealEngine } from "./harness.js";

const STEP = 1 / 60;
const Body = defineComponent({
  name: "PausedSelfBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

interface Life {
  readonly self: ActorSelf;
  readonly scope: IGwenScope;
}

type Moment = "factory" | "reset" | "enable" | "disable" | "release";

/** What `useSelf()` and the current scope give the factory that runs. */
function lifeOfFactory(): Life {
  const self = useSelf();
  const scope = getCurrentScope();
  if (scope === null) throw new Error("no actor scope");
  return { self, scope };
}

/** One actor and its pool of one. `calls` lists every callback, `on[moment]` runs at it. */
function actorKit(name: string, over: PrefabDefinition<readonly ComponentDef[]> = prefab) {
  const on: Partial<Record<Moment, (life: Life) => void>> = {};
  const calls: string[] = [];
  const lives: Life[] = [];
  const Actor = defineActor(name, over, () => {
    const life = lifeOfFactory();
    lives.push(life);
    const note = (call: string, moment?: Moment) => (): void => {
      calls.push(call);
      if (moment) on[moment]?.(life);
    };
    onReset(note("reset", "reset"));
    onEnable(note("enable", "enable"));
    onUpdate(note("update"));
    onDisable(note("disable", "disable"));
    onRelease(note("release", "release"));
    onDestroy(() => void calls.push(`destroy ${life.scope.state}`));
    on.factory?.(life);
  });
  const definition = defineActorPool(Actor, { size: 1 });
  async function open(engine: GwenEngine) {
    await engine.use(Actor._plugin);
    await engine.use(definition.plugin);
    const pool = engine.run(() => useActorPool(definition));
    const counts = (): number[] => [pool.stats().active, pool.stats().available];
    return { pool, counts };
  }
  /** The life of the factory that ran at `at`, in order. */
  function life(at = 0): Life {
    const found = lives[at];
    if (!found) throw new Error(`no life ${at}`);
    return found;
  }
  return { on, calls, life, open };
}

interface Rig {
  readonly engine: GwenEngine;
  /** Every `warn` entry of this engine, in order. */
  readonly warns: GwenLogEntry[];
}

/** Boot a real engine, run `body` on it, then dispose it. */
async function withEngine(body: (rig: Rig) => Promise<void>): Promise<void> {
  const warns: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: {
      providers: [{ handle: (e) => void (e.level === "warn" && warns.push(e)) }],
    },
  });
  try {
    await handle.advance(0, STEP);
    await body({ engine: handle.engine, warns });
  } finally {
    await handle.dispose();
  }
}

type Opened = Rig &
  ReturnType<typeof actorKit> &
  Awaited<ReturnType<ReturnType<typeof actorKit>["open"]>>;

/** `body` on a fresh engine with the pool of one kit installed. */
async function withPool(body: (run: Opened) => Promise<void>): Promise<void> {
  await withEngine(async (rig) => {
    const kit = actorKit("paused");
    await body({ ...rig, ...kit, ...(await kit.open(rig.engine)) });
  });
}

const selfWarns = (warns: GwenLogEntry[]): number =>
  warns.filter((entry) => entry.message.includes("useSelf")).length;
const devWarns = (count: number): number => (__GWEN_DEV__ ? count : 0);

const fail = (): never => {
  throw new Error("boom");
};

describe("a paused pooled actor", () => {
  it("releases itself while the game paused it", () =>
    withPool(async ({ engine, pool, counts, calls, life, warns }) => {
      const id = pool.acquire();
      await engine.advance(STEP);
      calls.length = 0;
      life().scope.pause();
      life().self.release();
      await engine.advance(STEP);
      expect([calls.splice(0), counts(), selfWarns(warns)]).toEqual([
        ["disable", "release"],
        [0, 1],
        0,
      ]);
      const next = pool.acquire();
      const state = life().scope.state;
      await engine.advance(STEP);
      const woken = calls.splice(0);
      life().self.release();
      await engine.advance(STEP);
      const again = [calls.splice(0), counts()];
      pool.destroyAll();
      expect([next, state, woken, again, calls, selfWarns(warns)]).toEqual([
        id,
        "active",
        ["reset", "enable", "update"],
        [
          ["update", "disable", "release"],
          [0, 1],
        ],
        ["destroy active"],
        0,
      ]);
    }));

  it("takes pool.release of a paused actor", async () => {
    for (const at of ["factory", "reset", "game"] as const) {
      await withPool(async ({ engine, pool, counts, calls, on, life, warns }) => {
        const pauseAndRelease = ({ self, scope }: Life): void => {
          scope.pause();
          pool.release(self.id);
        };
        if (at === "reset") {
          pool.release(pool.acquire());
          await engine.advance(STEP);
          calls.length = 0;
        }
        if (at !== "game") on[at] = pauseAndRelease;
        pool.acquire();
        if (at === "game") pauseAndRelease(life());
        await engine.advance(STEP);
        const reuse = at === "reset" ? ["reset", "enable"] : [];
        expect([at, [...calls], counts(), selfWarns(warns)]).toEqual([
          at,
          [...reuse, "disable", "release"],
          [0, 1],
          0,
        ]);
      });
    }
  });

  it("gives the slot back from each starting moment", async () => {
    for (const at of ["factory", "reset", "enable", "game"] as const) {
      await withPool(async ({ engine, pool, counts, calls, on, life, warns }) => {
        if (at !== "factory") {
          pool.release(pool.acquire());
          await engine.advance(STEP);
        }
        const pauseAndRelease = ({ self, scope }: Life): void => {
          scope.pause();
          self.release();
        };
        if (at !== "game") on[at] = pauseAndRelease;
        const id = pool.acquire();
        if (at === "game") pauseAndRelease(life());
        const before = counts();
        await engine.advance(STEP);
        expect([at, before, counts(), selfWarns(warns)]).toEqual([at, [1, 0], [0, 1], 0]);
        if (at !== "game") delete on[at];
        calls.length = 0;
        const next = pool.acquire();
        const state = life().scope.state;
        await engine.advance(STEP);
        expect([at, next, state, [...calls], counts()]).toEqual([
          at,
          id,
          "active",
          ["reset", "enable", "update"],
          [1, 0],
        ]);
      });
    }
  });

  it("counts two releases of a paused life once", () =>
    withPool(async ({ engine, pool, counts, calls, life, warns }) => {
      pool.acquire();
      life().scope.pause();
      life().self.release();
      life().self.release();
      await engine.advance(STEP);
      await engine.advance(STEP);
      expect([[...calls], counts(), selfWarns(warns)]).toEqual([["disable", "release"], [0, 1], 0]);
    }));

  it("drops a release made while the pool takes it back", async () => {
    for (const at of ["disable", "release"] as const) {
      for (const paused of [false, true]) {
        await withPool(async ({ engine, pool, counts, calls, on, life, warns }) => {
          on[at] = ({ self }) => self.release();
          const id = pool.acquire();
          if (paused) life().scope.pause();
          life().self.release();
          await engine.advance(STEP);
          expect([at, paused, counts()]).toEqual([at, paused, [0, 1]]);
          delete on[at];
          // The frame of that flush: the next one would take a release still queued.
          const next = pool.acquire();
          await engine.advance(STEP);
          const first = paused ? [] : ["update"];
          expect([at, paused, next, [...calls], counts(), selfWarns(warns)]).toEqual([
            at,
            paused,
            id,
            [...first, "disable", "release", "reset", "enable", "update"],
            [1, 0],
            0,
          ]);
        });
      }
    }

    // The pool marks the slot before it pauses it: a listener of that pause reads a released actor.
    await withPool(async ({ engine, pool, counts, calls, life, warns }) => {
      const id = pool.acquire();
      const { self, scope } = life();
      scope.onStateChange((state) => {
        if (state === "dormant") self.release();
      });
      self.release();
      await engine.advance(STEP);
      const next = pool.acquire();
      await engine.advance(STEP);
      expect([next, [...calls], counts(), selfWarns(warns)]).toEqual([
        id,
        ["update", "disable", "release", "reset", "enable", "update"],
        [1, 0],
        devWarns(1),
      ]);
    });
  });

  it("stays asleep when the game resumes it", async () => {
    for (const by of ["self", "pool"] as const) {
      await withPool(async ({ engine, pool, counts, calls, life, warns }) => {
        const id = pool.acquire();
        pool.release(id);
        await engine.advance(STEP);
        life().scope.resume();
        calls.length = 0;
        if (by === "self") life().self.release();
        else pool.release(id);
        const next = pool.acquire();
        await engine.advance(STEP);
        expect([by, next, [...calls], counts(), selfWarns(warns)]).toEqual([
          by,
          id,
          ["reset", "enable", "update"],
          [1, 0],
          devWarns(by === "self" ? 1 : 0),
        ]);
      });
    }
  });

  it("stays asleep after a reuse that threw", () =>
    withPool(async ({ engine, pool, counts, calls, on, life, warns }) => {
      const id = pool.acquire();
      pool.release(id);
      await engine.advance(STEP);
      calls.length = 0;
      on.reset = fail;
      expect(() => pool.acquire()).toThrow("boom");
      delete on.reset;
      life().self.release();
      const asleep = [calls.splice(0), counts(), selfWarns(warns)];
      life().scope.resume();
      life().self.release();
      const next = pool.acquire();
      await engine.advance(STEP);
      expect([asleep, next, [...calls], counts(), selfWarns(warns)]).toEqual([
        [["reset", "disable", "release"], [0, 1], devWarns(1)],
        id,
        ["reset", "enable", "update"],
        [1, 0],
        devWarns(2),
      ]);
    }));

  it("releases with no component on two engines", () =>
    withEngine((one) =>
      withEngine(async (two) => {
        const kit = actorKit("bare", definePrefab([]));
        const a = await kit.open(one.engine);
        const b = await kit.open(two.engine);
        const ids = [a.pool.acquire(), b.pool.acquire()];
        const [first, second] = [kit.life(0), kit.life(1)];
        first.scope.pause();
        second.scope.pause();
        first.self.release();
        await one.engine.advance(STEP);
        await two.engine.advance(STEP);
        expect([a.counts(), b.counts()]).toEqual([
          [0, 1],
          [1, 0],
        ]);
        second.self.release();
        await two.engine.advance(STEP);
        expect([a.counts(), b.counts()]).toEqual([
          [0, 1],
          [0, 1],
        ]);
        first.scope.resume();
        first.self.release();
        const next = a.pool.acquire();
        await one.engine.advance(STEP);
        expect([next, a.counts(), selfWarns(one.warns), selfWarns(two.warns)]).toEqual([
          ids[0],
          [1, 0],
          devWarns(1),
          0,
        ]);

        // With no pool, a paused actor ends.
        let plain: Life | undefined;
        let destroys = 0;
        const Plain = defineActor("paused-plain", prefab, () => {
          plain = lifeOfFactory();
          onDestroy(() => void (destroys += 1));
        });
        await one.engine.use(Plain._plugin);
        const id = one.engine.run(() => Plain._plugin.spawn());
        plain?.scope.pause();
        plain?.self.release();
        expect([one.engine.isAlive(id), destroys]).toEqual([false, 1]);
      }),
    ));
});
