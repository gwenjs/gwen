/**
 * A layout belongs to the scope current when `useLayout` runs: its chunk hook pauses with that
 * scope and the layout is disposed with it. Real engine, real WASM. The scope is read with
 * `getCurrentScope()` inside a system factory or a plugin setup, then driven through its own
 * `dispose`, `pause` and `resume`.
 */
import { describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import { GwenError } from "@gwenjs/schema";
import type { GwenErrorPayload, IGwenScope } from "@gwenjs/schema";
import {
  defineActor,
  defineLayout,
  definePrefab,
  placeActor,
  useActor,
  useLayout,
} from "../../src/actor/index";
import type { LayoutHandle, PlaceHandle } from "../../src/actor/index";
import { ActorErrorCodes, CoreErrorCodes } from "../../src/errors.generated";
import { onCleanup } from "../../src/index";
import type { GwenEngine } from "../../src/engine/types/engine";
import { defineSystem } from "../../src/system/index";
import { createRealEngine } from "./harness.js";

const FRAME = 1 / 60;

let serial = 0;
/** A name no other definition of this worker uses. */
function uid(prefix: string): string {
  serial += 1;
  return `${prefix}Owner${serial}`;
}

/** Runs `body` on a fresh real-WASM engine and disposes it in `finally`. */
async function withEngine(
  body: (engine: GwenEngine, advance: Advance) => Promise<void>,
): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 256 });
  try {
    await body(handle.engine, (frames) => handle.advance(frames, FRAME));
  } finally {
    await handle.dispose();
  }
}

type Advance = (frames: number) => Promise<void>;

/** The pieces every test needs: a rock actor, a layout of five rocks, a counter. */
function rocks(failOnDestroy?: Error) {
  const Rock = defineActor(definePrefab([]), () => {
    if (failOnDestroy !== undefined) {
      onCleanup(() => {
        throw failOnDestroy;
      });
    }
    return {};
  });
  const Level = defineLayout(() => ({
    a: placeActor(Rock),
    b: placeActor(Rock),
    c: placeActor(Rock),
    d: placeActor(Rock),
    e: placeActor(Rock),
  }));
  const count = (engine: GwenEngine): number => engine.run(() => useActor(Rock).count());
  return { Rock, Level, count };
}

type RockLevel = ReturnType<typeof rocks>["Level"];

/** What a factory or a setup keeps for the test: its scope, and the layouts it made. */
interface Held {
  scope: IGwenScope | null;
  handles: LayoutHandle<Record<string, PlaceHandle<unknown>>>[];
}

function heldScope(held: Held): IGwenScope {
  if (held.scope === null) throw new Error("the factory kept no scope");
  return held.scope;
}

/** A system whose factory keeps its scope and makes one layout from `make`. */
function layoutSystem(held: Held, make: () => void) {
  return defineSystem(uid("Loader"), () => {
    held.scope = getCurrentScope();
    make();
  });
}

function newHeld(): Held {
  return { scope: null, handles: [] };
}

function chunked(Level: RockLevel, held: Held, lazy: boolean): () => void {
  return () => {
    held.handles.push(useLayout(Level, { chunkSize: 1, lazy }));
  };
}

describe("useLayout owner scope", () => {
  it("L01 system factory layout dies with its scope", async () => {
    await withEngine(async (engine, advance) => {
      const { Rock, Level, count } = rocks();
      await engine.use(Rock._plugin);
      const held = newHeld();
      await engine.use(layoutSystem(held, chunked(Level, held, false))());
      const base = engine.getStats().entityCount;
      await advance(2);
      const midLoad = count(engine);
      heldScope(held).dispose();
      await advance(8);
      expect({
        midLoad,
        after: count(engine),
        entitiesLeft: engine.getStats().entityCount - base,
      }).toEqual({ midLoad: 2, after: 0, entitiesLeft: 0 });
    });
  });

  it("L02 plugin setup layout dies with its scope", async () => {
    await withEngine(async (engine, advance) => {
      const { Rock, Level, count } = rocks();
      await engine.use(Rock._plugin);
      const held = newHeld();
      await engine.use({
        name: uid("Setup"),
        setup() {
          held.scope = getCurrentScope();
          chunked(Level, held, false)();
        },
      });
      const base = engine.getStats().entityCount;
      await advance(2);
      const midLoad = count(engine);
      heldScope(held).dispose();
      await advance(8);
      expect({
        midLoad,
        after: count(engine),
        entitiesLeft: engine.getStats().entityCount - base,
      }).toEqual({ midLoad: 2, after: 0, entitiesLeft: 0 });
    });
  });

  it("L03 layout freezes while its scope is paused", async () => {
    await withEngine(async (engine, advance) => {
      const { Rock, Level, count } = rocks();
      await engine.use(Rock._plugin);
      const held = newHeld();
      await engine.use(layoutSystem(held, chunked(Level, held, false))());
      await advance(1);
      const before = count(engine);
      heldScope(held).pause();
      await advance(3);
      const paused = count(engine);
      heldScope(held).resume();
      await advance(6);
      expect({ before, paused, end: count(engine) }).toEqual({ before: 1, paused: 1, end: 5 });
    });
  });

  it("failed dispose at scope cleanup is reported, other cleanups run", async () => {
    await withEngine(async (engine) => {
      const boom = new Error("rock cleanup failed");
      const { Rock, Level, count } = rocks(boom);
      await engine.use(Rock._plugin);
      const events: GwenErrorPayload[] = [];
      const off = engine.errors.on((event) => events.push(event));
      try {
        const held = newHeld();
        const order: string[] = [];
        await engine.use({
          name: uid("Setup"),
          setup() {
            const scope = getCurrentScope();
            held.scope = scope;
            scope?.onCleanup(() => order.push("registered before the layout"));
            held.handles.push(useLayout(Level));
            scope?.onCleanup(() => order.push("registered after the layout"));
          },
        });
        const before = count(engine);
        heldScope(held).dispose();
        for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
        expect({
          before,
          codes: events.map((event) => event.code),
          cause: events.map((event) => event.error),
          order: [...order].sort(),
        }).toEqual({
          before: 5,
          codes: [CoreErrorCodes.LAYOUT_DISPOSE_FAILED],
          cause: [boom],
          order: ["registered after the layout", "registered before the layout"],
        });
      } finally {
        off();
      }
    });
  });

  it("two engines, owner disposed on A leaves B", async () => {
    const a = await createRealEngine({ variant: "light", maxEntities: 256 });
    const b = await createRealEngine({ variant: "light", maxEntities: 256 });
    try {
      const { Rock, Level, count } = rocks();
      const heldA = newHeld();
      const heldB = newHeld();
      await a.engine.use(Rock._plugin);
      await b.engine.use(Rock._plugin);
      await a.engine.use(layoutSystem(heldA, chunked(Level, heldA, false))());
      await b.engine.use(layoutSystem(heldB, chunked(Level, heldB, false))());
      await a.advance(8, FRAME);
      await b.advance(8, FRAME);
      const loaded = { a: count(a.engine), b: count(b.engine) };
      heldScope(heldA).dispose();
      await a.advance(2, FRAME);
      await b.advance(2, FRAME);
      expect({ loaded, a: count(a.engine), b: count(b.engine) }).toEqual({
        loaded: { a: 5, b: 5 },
        a: 0,
        b: 5,
      });
    } finally {
      await a.dispose();
      await b.dispose();
    }
  });

  it("owner disposed mid-load resolves the load silently", async () => {
    await withEngine(async (engine, advance) => {
      const { Rock, Level, count } = rocks();
      await engine.use(Rock._plugin);
      const events: GwenErrorPayload[] = [];
      const off = engine.errors.on((event) => events.push(event));
      try {
        const held = newHeld();
        await engine.use(layoutSystem(held, chunked(Level, held, true))());
        const handle = held.handles[0];
        if (handle === undefined) throw new Error("the factory made no layout");
        const loading = handle.load();
        await advance(2);
        const midLoad = count(engine);
        heldScope(held).dispose();
        await advance(8);
        await loading;
        expect({
          midLoad,
          rocks: count(engine),
          active: handle.active,
          events: events.map((event) => event.code),
        }).toEqual({ midLoad: 2, rocks: 0, active: false, events: [] });
      } finally {
        off();
      }
    });
  });

  it("second load after pause loads once", async () => {
    await withEngine(async (engine, advance) => {
      const { Rock, Level, count } = rocks();
      await engine.use(Rock._plugin);
      const held = newHeld();
      await engine.use(layoutSystem(held, chunked(Level, held, true))());
      const handle = held.handles[0];
      if (handle === undefined) throw new Error("the factory made no layout");
      const first = handle.load();
      await advance(1);
      heldScope(held).pause();
      const second = handle.load();
      await advance(3);
      const paused = count(engine);
      heldScope(held).resume();
      await advance(8);
      await Promise.all([first, second]);
      expect({ paused, end: count(engine) }).toEqual({ paused: 1, end: 5 });
    });
  });

  it("dispose before first chunk and after the end", async () => {
    await withEngine(async (engine, advance) => {
      const { Rock, Level, count } = rocks();
      await engine.use(Rock._plugin);
      const early = newHeld();
      await engine.use(layoutSystem(early, chunked(Level, early, false))());
      heldScope(early).dispose();
      await advance(8);
      const afterEarly = count(engine);

      const base = engine.getStats().entityCount;
      const late = newHeld();
      await engine.use(layoutSystem(late, chunked(Level, late, false))());
      await advance(8);
      const loaded = count(engine);
      heldScope(late).dispose();
      await advance(1);
      expect({
        afterEarly,
        loaded,
        afterLate: count(engine),
        entitiesLeft: engine.getStats().entityCount - base,
      }).toEqual({ afterEarly: 0, loaded: 5, afterLate: 0, entitiesLeft: 0 });
    });
  });

  it("load after owner disposed rejects with ACTOR_SPAWN_AFTER_SCOPE_END and spawns nothing", async () => {
    await withEngine(async (engine, advance) => {
      const { Rock, Level, count } = rocks();
      await engine.use(Rock._plugin);
      const held = newHeld();
      await engine.use(
        layoutSystem(held, () => {
          held.handles.push(useLayout(Level, { chunkSize: 1, lazy: true }));
          held.handles.push(useLayout(Level, { lazy: true }));
        })(),
      );
      heldScope(held).dispose();
      const loading = await Promise.all(
        held.handles.map((handle) =>
          handle.load().then(
            () => "resolved",
            (error: unknown) => (error instanceof GwenError ? error.code : String(error)),
          ),
        ),
      );
      await advance(8);
      expect({
        loading,
        rocks: count(engine),
        active: held.handles.map((handle) => handle.active),
      }).toEqual({
        loading: [ActorErrorCodes.SPAWN_AFTER_SCOPE_END, ActorErrorCodes.SPAWN_AFTER_SCOPE_END],
        rocks: 0,
        active: [false, false],
      });
    });
  });
});
