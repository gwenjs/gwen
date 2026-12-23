/**
 * An `init` that returns a promise, in a production build. Real WASM, public API only.
 * The promise always resolves: no test leaves a rejection behind.
 */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
} from "../../src/actor/index";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Kind = defineComponent({
  name: "P3InitAsyncKind",
  schema: { k: Types.f32 },
  defaults: { k: 0 },
});
const Pos = defineComponent({
  name: "P3InitAsyncPos",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

interface Props {
  k: number;
  /** True: `init` returns a promise, after its synchronous `set`. */
  later: boolean;
}

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

function codeOf(error: unknown): unknown {
  if (typeof error === "object" && error !== null && "code" in error) return error.code;
  return String(error);
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("async init in a production build", () => {
  it.runIf(!__GWEN_DEV__)("prod async init spawn throws and creates no entity", async () => {
    await withEngine(async ({ engine }) => {
      const Async = defineActor(
        "p3-init-async-spawn",
        definePrefab([Kind], { init: async (_p: void) => {} }),
        () => {},
      );
      await engine.use(Async._plugin);
      const before = engine.getStats().entityCount;
      const error = caught(() => engine.run(() => useActor(Async).spawn()));
      expect({
        code: codeOf(error),
        entities: engine.getStats().entityCount - before,
      }).toEqual({ code: "CORE:PREFAB_INIT_ASYNC", entities: 0 });
    });
  });

  it.runIf(!__GWEN_DEV__)(
    "prod async init error keeps the first line and drops the hint",
    async () => {
      await withEngine(async ({ engine }) => {
        const Async = defineActor(
          "p3-init-async-line",
          definePrefab([Kind], { init: async (_p: void) => {} }),
          () => {},
        );
        await engine.use(Async._plugin);
        const error = caught(() => engine.run(() => useActor(Async).spawn()));
        expect(codeOf(error)).toBe("CORE:PREFAB_INIT_ASYNC");
        const text = error instanceof Error ? error.message : String(error);
        expect({
          line: text.split("\n")[0],
          hint:
            typeof error === "object" && error !== null && "hint" in error
              ? error.hint
              : "no hint property",
        }).toEqual({
          line: '[definePrefab()] init of "p3-init-async-line" returned a promise. init runs before the entity exists and must be synchronous.',
          hint: undefined,
        });
      });
    },
  );

  it.runIf(!__GWEN_DEV__)("prod async base init throws through a composed prefab", async () => {
    await withEngine(async ({ engine }) => {
      const Base = definePrefab([Kind], { init: async (_p: void) => {} });
      const Child = definePrefab([Base, Pos], {
        init: (_p: void, set) => {
          set(Pos, { x: 1 });
        },
      });
      const Async = defineActor("p3-init-async-base", Child, () => {});
      await engine.use(Async._plugin);
      const before = engine.getStats().entityCount;
      const error = caught(() => engine.run(() => useActor(Async).spawn()));
      expect({
        code: codeOf(error),
        entities: engine.getStats().entityCount - before,
      }).toEqual({ code: "CORE:PREFAB_INIT_ASYNC", entities: 0 });
    });
  });

  it.runIf(!__GWEN_DEV__)("prod pool reuse with async init throws and keeps the slot", async () => {
    await withEngine(async (handle) => {
      const { engine } = handle;
      const Unit = defineActor(
        "p3-init-async-pool",
        definePrefab([Kind], {
          init: (p: Props, set) => {
            set(Kind, { k: p.k });
            return p.later ? Promise.resolve() : undefined;
          },
        }),
        () => {},
      );
      await engine.use(Unit._plugin);
      const Pool = defineActorPool(Unit, { size: 1 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const first = engine.run(() => pool.acquire({ k: 1, later: false }));
      pool.release(first);
      await handle.advance(STEP, STEP);
      const error = caught(() => engine.run(() => pool.acquire({ k: 2, later: true })));
      expect(codeOf(error)).toBe("CORE:PREFAB_INIT_ASYNC");
      const next = engine.run(() => pool.acquire({ k: 3, later: false }));
      expect({ id: next, row: engine.getComponent(next, Kind) }).toEqual({
        id: first,
        row: { k: 3 },
      });
    });
  });

  it.runIf(!__GWEN_DEV__)("prod run is released after an async init threw", async () => {
    await withEngine(async ({ engine }) => {
      const sets: unknown[] = [];
      const Unit = defineActor(
        "p3-init-async-run",
        definePrefab([Kind], {
          init: (p: Props, set) => {
            sets.push(set);
            set(Kind, { k: p.k });
            return p.later ? Promise.resolve() : undefined;
          },
        }),
        () => {},
      );
      await engine.use(Unit._plugin);
      const units = engine.run(() => useActor(Unit));
      const error = caught(() => engine.run(() => units.spawn({ k: 1, later: true })));
      expect(codeOf(error)).toBe("CORE:PREFAB_INIT_ASYNC");
      const second = engine.run(() => units.spawn({ k: 2, later: false }));
      const third = engine.run(() => units.spawn({ k: 3, later: false }));
      // Each depth leases its two runs in turn: a released depth gives the first one back.
      expect({
        second: engine.getComponent(second, Kind),
        third: engine.getComponent(third, Kind),
        released: sets[0] === sets[2],
      }).toEqual({ second: { k: 2 }, third: { k: 3 }, released: true });
    });
  });
});
