/**
 * The messages of `init` name the prefab that has a name, and the actor that spawns it.
 * `usePrefab` and `placePrefab` have no actor. Real WASM, public API only.
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { ComponentDef } from "../../src/system/runtime/define-system";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import {
  defineActor,
  defineActorPool,
  defineLayout,
  definePrefab,
  placePrefab,
  useActor,
  useActorPool,
  useLayout,
  usePrefab,
} from "../../src/actor/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Kind = defineComponent({
  name: "NameKind",
  schema: { k: Types.f32 },
  defaults: { k: 0 },
});
const Vel = defineComponent({ name: "NameVel", schema: { x: Types.f32 }, defaults: { x: 0 } });
const Other = defineComponent({
  name: "NameOther",
  schema: { o: Types.f32 },
  defaults: { o: 0 },
});

// A list typed as `ComponentDef[]` lets `set` take any component: the runtime check holds.
const held: ComponentDef[] = [Kind];

/** A prefab whose `init` writes a component it does not hold. */
function foreign(name?: string) {
  return definePrefab(held, {
    ...(name === undefined ? {} : { name }),
    init: (_p: void, set) => {
      set(Other, { o: 1 });
    },
  });
}

/** The whole first line of an unknown-component message that starts with `start`. */
function unknown(start: string): string {
  return `[definePrefab()] ${start} wrote "NameOther", which the prefab does not hold (it holds: NameKind).`;
}

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(
  body: (handle: RealEngineHandle) => Promise<void>,
  variant: "light" | "physics2d" = "light",
): Promise<void> {
  const handle = await createRealEngine({ variant, maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

function firstLine(error: unknown): string {
  return error instanceof Error ? error.message.split("\n", 1).join("") : String(error);
}

function lineOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return firstLine(error);
  }
  return "no error";
}

/** The first line of what a spawn of a new actor `actor` on `prefab` throws. */
async function actorLine(
  handle: RealEngineHandle,
  actor: string,
  prefab: ReturnType<typeof foreign>,
): Promise<string> {
  const Unit = defineActor(actor, prefab, () => {});
  await handle.engine.use(Unit._plugin);
  return lineOf(() => handle.engine.run(() => useActor(Unit).spawn()));
}

/** The first line of what loading a layout that places `prefab` rejects with. */
function placeLine(handle: RealEngineHandle, prefab: ReturnType<typeof foreign>): Promise<string> {
  const layout = defineLayout(() => ({ a: placePrefab(prefab) }));
  return handle.engine
    .run(() => useLayout(layout, { lazy: true }))
    .load()
    .then(() => "loaded", firstLine);
}

it("unknown component names both", () =>
  withEngine(async (handle) => {
    expect(await actorLine(handle, "Goblin", foreign("GoblinPrefab"))).toBe(
      unknown('init of prefab "GoblinPrefab" (actor "Goblin")'),
    );
  }));

it("promise init names both", () =>
  withEngine(async ({ engine }) => {
    // A novice writes `async init`: a function that returns a promise is a valid `void` function.
    const Async = defineActor(
      "Goblin",
      definePrefab([Kind], { name: "GoblinPrefab", init: async (_p: void) => {} }),
      () => {},
    );
    await engine.use(Async._plugin);
    expect(lineOf(() => engine.run(() => useActor(Async).spawn()))).toBe(
      '[definePrefab()] init of prefab "GoblinPrefab" (actor "Goblin") returned a promise. init runs before the entity exists and must be synchronous.',
    );
  }));

it("late set names both", () =>
  withEngine(async ({ engine }) => {
    let late: ((def: typeof Kind, patch: { k: number }) => void) | undefined;
    const Leak = defineActor(
      "Goblin",
      definePrefab([Kind], {
        name: "GoblinPrefab",
        init: (_p: void, set) => {
          late = set;
        },
      }),
      () => {},
    );
    await engine.use(Leak._plugin);
    engine.run(() => useActor(Leak).spawn());
    expect(lineOf(() => late?.(Kind, { k: 3 }))).toBe(
      '[definePrefab()] init of prefab "GoblinPrefab" (actor "Goblin") wrote a component after it returned. init runs before the entity exists and must be synchronous.',
    );
  }));

it("flat at3d names both", () =>
  withEngine(async ({ engine }) => {
    const Deep = defineActor(
      "Goblin",
      definePrefab([Kind], {
        name: "GoblinPrefab",
        init: (_p: void, set) => set.at3d(1, 2, 3),
      }),
      () => {},
    );
    await engine.use(Deep._plugin);
    expect(lineOf(() => engine.run(() => useActor(Deep).spawn()))).toBe(
      '[definePrefab()] init of prefab "GoblinPrefab" (actor "Goblin") called set.at3d(x, y, z), and this engine has no 3D transform (variant physics2d).',
    );
  }, "physics2d"));

it("pool lost component names both", () =>
  withEngine(async (handle) => {
    const { engine } = handle;
    const Unit = defineActor(
      "Goblin",
      definePrefab([Kind, Vel], {
        name: "GoblinPrefab",
        init: (_p: void, set) => set(Vel, { x: 1 }),
      }),
      () => {},
    );
    const Pool = defineActorPool(Unit, { size: 1 });
    await engine.use(Unit._plugin);
    await engine.use(Pool.plugin);
    const pool = engine.run(() => useActorPool(Pool));
    const id = engine.run(() => pool.acquire());
    engine.removeComponent(id, Vel);
    pool.release(id);
    await handle.advance(1, STEP);
    expect(lineOf(() => engine.run(() => pool.acquire()))).toBe(
      '[pool.acquire()] init of prefab "GoblinPrefab" (actor "Goblin") wrote "NameVel", which this pooled slot no longer has (a previous life removed it).',
    );
  }));

it("each actor is named", () =>
  withEngine(async (handle) => {
    const shared = foreign("GoblinPrefab");
    const lines = [
      await actorLine(handle, "Scout", shared),
      await actorLine(handle, "Brute", shared),
    ];
    expect(lines).toEqual([
      unknown('init of prefab "GoblinPrefab" (actor "Scout")'),
      unknown('init of prefab "GoblinPrefab" (actor "Brute")'),
    ]);
  }));

it("same name shows both", () =>
  withEngine(async (handle) => {
    expect(await actorLine(handle, "Goblin", foreign("Goblin"))).toBe(
      unknown('init of prefab "Goblin" (actor "Goblin")'),
    );
  }));

it("empty name is no name", () =>
  withEngine(async (handle) => {
    const Empty = foreign("");
    const lines = [
      await actorLine(handle, "Goblin", Empty),
      lineOf(() => handle.engine.run(() => usePrefab(Empty).spawn())),
    ];
    expect(lines).toEqual([unknown('init of "Goblin"'), unknown('init of "anonymous"')]);
  }));

it("usePrefab names prefab only", () =>
  withEngine(async ({ engine }) => {
    const Bullet = foreign("BulletPrefab");
    expect(lineOf(() => engine.run(() => usePrefab(Bullet).spawn()))).toBe(
      unknown('init of prefab "BulletPrefab"'),
    );
  }));

it("placePrefab names prefab only", () =>
  withEngine(async (handle) => {
    const lines = [
      await placeLine(handle, foreign("BulletPrefab")),
      await placeLine(handle, foreign()),
    ];
    expect(lines).toEqual([
      unknown('init of prefab "BulletPrefab"'),
      unknown('init of "anonymous"'),
    ]);
  }));

/** In a production build a swap does not run `init` again: there is no message to read. */
it.runIf(__GWEN_DEV__)("hot swap names both", () =>
  withEngine(async ({ engine }) => {
    const Old = defineActor("Goblin", definePrefab([Kind], { name: "GoblinPrefab" }), () => {});
    await engine.use(Old._plugin);
    engine.run(() => useActor(Old).spawn());
    const lines: string[] = [];
    const off = engine.errors.on((event) => {
      lines.push(firstLine(event.error));
    });
    try {
      const gained: ComponentDef[] = [Kind, Vel];
      const next = definePrefab(gained, {
        name: "GoblinPrefab",
        init: (_p: void, set) => {
          set(Other, { o: 1 });
        },
      });
      await hotReplaceActor(
        Old,
        defineActor("Goblin", next, () => {}),
      );
    } finally {
      off();
    }
    expect(lines).toEqual([
      '[definePrefab()] init of prefab "GoblinPrefab" (actor "Goblin") wrote "NameOther", which the prefab does not hold (it holds: NameKind, NameVel).',
    ]);
  }),
);

const EN = "The message names a named prefab and the spawning actor.";
const FR = "Le message nomme le prefab nommé et l'acteur.";

/** The `cause` of one language, from the table entry of `code`. */
function causeOf(table: string, code: string, lang: "en" | "fr"): string {
  const from = table.indexOf(`"name": "${code}"`);
  const start = table.indexOf(`"${lang}": {"cause":"`, from);
  const end = table.indexOf('","fix":"', start);
  return from < 0 || start < 0 || end < 0 ? "" : table.slice(start, end);
}

it("causes say prefab is named", () => {
  const table = readFileSync(new URL("../../errors.table.json", import.meta.url), "utf8");
  const codes = ["PREFAB_SET_UNKNOWN_COMPONENT", "PREFAB_INIT_ASYNC", "SPAWN_POSE_3D_UNAVAILABLE"];
  const ends = codes.map((code) => [
    causeOf(table, code, "en").slice(-EN.length),
    causeOf(table, code, "fr").slice(-FR.length),
  ]);
  expect(ends).toEqual(codes.map(() => [EN, FR]));
});
