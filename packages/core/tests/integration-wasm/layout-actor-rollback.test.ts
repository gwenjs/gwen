/** On real wasm, a layout that fails to load or is disposed despawns the actors it placed. */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenPlugin } from "../../src/engine/engine-types";
import type { GwenEngine } from "../../src/engine/types/engine";
import { onCleanup } from "../../src/index";
import { defineActor, definePrefab, onDestroy, useActor } from "../../src/actor/index";
import { defineLayout } from "../../src/actor/runtime/define-layout.js";
import { placeActor, placeGroup } from "../../src/actor/runtime/place.js";
import { useLayout } from "../../src/actor/runtime/use-layout.js";
import { createRealEngine } from "./harness.js";

const FRAME = 1 / 60;

const Body = defineComponent({
  name: "LayoutRollbackBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

type ActorDef = Parameters<typeof useActor>[0];

/** An actor that logs `<name> onDestroy` and `<name> onCleanup`, then throws `cleanupError` if set. */
function recordingActor(log: string[], name: string, cleanupError?: Error) {
  return defineActor(prefab, () => {
    onDestroy(() => log.push(`${name} onDestroy`));
    onCleanup(() => {
      log.push(`${name} onCleanup`);
      if (cleanupError !== undefined) throw cleanupError;
    });
    return {};
  });
}

/** An actor whose factory throws `error`. */
function failingActor(error: Error) {
  return defineActor(prefab, (): object => {
    throw error;
  });
}

/** The rejection value of `promise`, or `undefined` when it resolves. */
function rejection(promise: Promise<void>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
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

function withTwoEngines(body: (first: GwenEngine, second: GwenEngine) => Promise<void>) {
  return withEngine((first) => withEngine((second) => body(first, second)));
}

async function install(engine: GwenEngine, ...defs: { readonly _plugin: GwenPlugin }[]) {
  for (const def of defs) await engine.use(def._plugin);
}

function countOf(engine: GwenEngine, def: ActorDef): number {
  return engine.run(() => useActor(def).count());
}

function entities(engine: GwenEngine): number {
  return engine.getStats().entityCount;
}

describe("a layout and its placed actors", () => {
  it("a placed actor whose factory throws leaves no entity and rolls back the actors placed before it", async () => {
    await withEngine(async (engine) => {
      const log: string[] = [];
      const error = new Error("bad factory");
      const Ok = recordingActor(log, "ok");
      const Bad = failingActor(error);
      await install(engine, Ok, Bad);
      const before = entities(engine);
      const layout = defineLayout(() => ({
        group: placeGroup({}),
        ok: placeActor(Ok),
        bad: placeActor(Bad),
      }));
      const handle = engine.run(() => useLayout(layout, { lazy: true }));
      expect(await rejection(handle.load())).toBe(error);
      expect([countOf(engine, Ok), entities(engine) - before, log]).toEqual([
        0,
        0,
        ["ok onDestroy", "ok onCleanup"],
      ]);
    });
  });

  it("a chunked layout whose second actor throws rolls back the first one", async () => {
    await withEngine(async (engine) => {
      const log: string[] = [];
      const error = new Error("bad factory");
      const Ok = recordingActor(log, "ok");
      const Bad = failingActor(error);
      await install(engine, Ok, Bad);
      const before = entities(engine);
      const layout = defineLayout(() => ({ ok: placeActor(Ok), bad: placeActor(Bad) }));
      const handle = engine.run(() => useLayout(layout, { lazy: true, chunkSize: 1 }));
      const outcome = rejection(handle.load());
      for (let frame = 0; frame < 3; frame++) await engine.advance(FRAME);
      expect(await outcome).toBe(error);
      expect([countOf(engine, Ok), entities(engine) - before, log]).toEqual([
        0,
        0,
        ["ok onDestroy", "ok onCleanup"],
      ]);
    });
  });

  it("dispose despawns the actors the layout placed", async () => {
    await withEngine(async (engine) => {
      const log: string[] = [];
      const Ok = recordingActor(log, "ok");
      await install(engine, Ok);
      const before = entities(engine);
      const layout = defineLayout(() => ({ group: placeGroup({}), ok: placeActor(Ok) }));
      const handle = engine.run(() => useLayout(layout, { lazy: true }));
      await handle.load();
      await handle.dispose();
      expect([countOf(engine, Ok), entities(engine) - before, log]).toEqual([
        0,
        0,
        ["ok onDestroy", "ok onCleanup"],
      ]);
    });
  });

  it("two layouts on one engine: disposing one leaves the actors of the other", async () => {
    await withEngine(async (engine) => {
      const log: string[] = [];
      const Ok = recordingActor(log, "ok");
      await install(engine, Ok);
      const layout = defineLayout(() => ({ ok: placeActor(Ok) }));
      const first = engine.run(() => useLayout(layout, { lazy: true }));
      const second = engine.run(() => useLayout(layout, { lazy: true }));
      await first.load();
      await second.load();
      await first.dispose();
      expect([countOf(engine, Ok), log]).toEqual([1, ["ok onDestroy", "ok onCleanup"]]);
    });
  });

  it("dispose outside engine.run despawns the actors, with two engines installed", async () => {
    await withTwoEngines(async (first, second) => {
      const log: string[] = [];
      const Ok = recordingActor(log, "ok");
      await install(first, Ok);
      await install(second, Ok);
      const layout = defineLayout(() => ({ ok: placeActor(Ok) }));
      const handle = first.run(() => useLayout(layout, { lazy: true }));
      await handle.load();
      await handle.dispose();
      expect([countOf(first, Ok), log]).toEqual([0, ["ok onDestroy", "ok onCleanup"]]);
    });
  });

  it("an onCleanup that throws in one placed actor does not leave the others alive, and dispose rejects with its error", async () => {
    await withEngine(async (engine) => {
      const log: string[] = [];
      const error = new Error("cleanup boom");
      const A = recordingActor(log, "a", error);
      const B = recordingActor(log, "b");
      // A later failure must not replace the first one.
      const C = recordingActor(log, "c", new Error("later cleanup boom"));
      await install(engine, A, B, C);
      const before = entities(engine);
      const layout = defineLayout(() => ({
        a: placeActor(A),
        b: placeActor(B),
        c: placeActor(C),
        group: placeGroup({}),
      }));
      const handle = engine.run(() => useLayout(layout, { lazy: true }));
      await handle.load();
      expect(await rejection(handle.dispose())).toBe(error);
      expect([countOf(engine, B), countOf(engine, C), entities(engine) - before, log]).toEqual([
        0,
        0,
        0,
        ["a onDestroy", "a onCleanup", "b onDestroy", "b onCleanup", "c onDestroy", "c onCleanup"],
      ]);
    });
  });

  it("dispose during a chunked load despawns the actors already spawned", async () => {
    await withEngine(async (engine) => {
      const log: string[] = [];
      const Ok = recordingActor(log, "ok");
      await install(engine, Ok);
      const before = entities(engine);
      const layout = defineLayout(() => ({ ok: placeActor(Ok), group: placeGroup({}) }));
      const handle = engine.run(() => useLayout(layout, { lazy: true, chunkSize: 1 }));
      const loading = handle.load();
      await engine.advance(FRAME);
      await handle.dispose();
      await loading;
      expect([countOf(engine, Ok), entities(engine) - before, log, handle.active]).toEqual([
        0,
        0,
        ["ok onDestroy", "ok onCleanup"],
        false,
      ]);
    });
  });

  it("an entity spawned by a placed actor's onDestroy survives dispose", async () => {
    await withEngine(async (engine) => {
      const log: string[] = [];
      const spawned: EntityId[] = [];
      const P = recordingActor(log, "p");
      const Q = defineActor(prefab, () => {
        onDestroy(() => {
          log.push("q onDestroy");
          // The allocator hands out the index the despawned p freed.
          spawned.push(engine.createEntity());
        });
        return {};
      });
      await install(engine, P, Q);
      const layout = defineLayout(() => ({ p: placeActor(P), q: placeActor(Q) }));
      const handle = engine.run(() => useLayout(layout, { lazy: true }));
      await handle.load();
      handle.refs.p.despawn();
      await handle.dispose();
      expect([log, spawned.map((id) => engine.isAlive(id))]).toEqual([
        ["p onDestroy", "p onCleanup", "q onDestroy"],
        [true],
      ]);
    });
  });

  it("dispose called again from a placed actor's onDestroy despawns each actor once and resolves", async () => {
    await withEngine(async (engine) => {
      const log: string[] = [];
      const slot: { dispose?: () => Promise<void> } = {};
      const nested: Promise<unknown>[] = [];
      const A = defineActor(prefab, () => {
        onDestroy(() => {
          log.push("a onDestroy");
          if (slot.dispose !== undefined) nested.push(rejection(slot.dispose()));
        });
        onCleanup(() => log.push("a onCleanup"));
        return {};
      });
      const B = recordingActor(log, "b");
      await install(engine, A, B);
      const before = entities(engine);
      const layout = defineLayout(() => ({
        group: placeGroup({}),
        a: placeActor(A),
        b: placeActor(B),
      }));
      const handle = engine.run(() => useLayout(layout, { lazy: true }));
      slot.dispose = handle.dispose;
      await handle.load();
      expect(await rejection(handle.dispose())).toBeUndefined();
      expect([
        countOf(engine, A),
        countOf(engine, B),
        entities(engine) - before,
        log,
        await Promise.all(nested),
      ]).toEqual([
        0,
        0,
        0,
        ["a onDestroy", "b onDestroy", "b onCleanup", "a onCleanup"],
        [undefined],
      ]);
    });
  });
});
