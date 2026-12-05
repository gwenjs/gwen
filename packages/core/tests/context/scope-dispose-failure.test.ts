/** A scope whose cleanup throws still runs every other cleanup, then rethrows the first error. */
import { afterEach, describe, expect, it } from "vitest";
import type { GwenErrorPayload, GwenLogEntry, IGwenScope } from "@gwenjs/schema";
import { getCurrentScope } from "@gwenjs/kit";
import { GwenScope } from "../../src/context/scope.js";
import { onCleanup, type GwenEngine, type GwenPlugin } from "../../src/index";
import { createEngine as openEngine } from "../../src/node";

const MESSAGE = "cleanup threw during scope dispose";
const engines: GwenEngine[] = [];

interface Sinks {
  entries: GwenLogEntry[];
  events: GwenErrorPayload[];
}

/** An engine whose logger and error bus deliver into the returned sinks. */
async function engineWithSinks(): Promise<{ engine: GwenEngine; sinks: Sinks }> {
  const sinks: Sinks = { entries: [], events: [] };
  const engine = await openEngine({
    logger: { providers: [{ handle: (entry) => sinks.entries.push(entry) }] },
  });
  engines.push(engine);
  engine.errors.on((event) => sinks.events.push(event));
  return { engine, sinks };
}

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

/** The error of each log entry written with `MESSAGE`. */
function logged(entries: GwenLogEntry[]): unknown[] {
  return entries
    .filter((entry) => entry.level === "error" && entry.message === MESSAGE)
    .map((entry) => entry.payload?.error);
}

/** The `[tag, payload]` of each log entry written with `MESSAGE`. */
function loggedEntries(entries: GwenLogEntry[]): unknown[] {
  return entries
    .filter((entry) => entry.level === "error" && entry.message === MESSAGE)
    .map((entry) => [entry.tag, entry.payload]);
}

/** The value `fn` returns, or what it throws. */
function attempt(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (error) {
    return error;
  }
}

/** Three cleanups run in the order `c`, `b`, `a`. `fail` maps a name to the error it throws. */
function plugin(
  name: string,
  order: string[],
  fail: Record<string, Error>,
  held: { scope: IGwenScope | null },
): GwenPlugin {
  return {
    name,
    setup() {
      held.scope = getCurrentScope();
      for (const step of ["a", "b", "c"]) {
        onCleanup(() => {
          order.push(step);
          const error = fail[step];
          if (error) throw error;
        });
      }
    },
  };
}

const boomA = new Error("boom a");
const boomB = new Error("boom b");
const boomC = new Error("boom c");

describe("plugin scope dispose", () => {
  it("unuse runs every onCleanup when the middle one throws and reports that error once", async () => {
    const { engine, sinks } = await engineWithSinks();
    const order: string[] = [];
    const held = { scope: null as IGwenScope | null };
    await engine.use(plugin("P", order, { b: boomB }, held));
    await engine.unuse("P");
    expect([order, sinks.events.map((e) => e.error), held.scope?.cleanupCount]).toEqual([
      ["c", "b", "a"],
      [boomB],
      0,
    ]);
  });

  it("a throw in the first cleanup to run does not stop the others", async () => {
    const { engine, sinks } = await engineWithSinks();
    const order: string[] = [];
    await engine.use(plugin("P", order, { c: boomC }, { scope: null }));
    await engine.unuse("P");
    expect([order, sinks.events.map((e) => e.error)]).toEqual([["c", "b", "a"], [boomC]]);
  });

  it("a throw in the last cleanup to run leaves the scope with no cleanup", async () => {
    const { engine, sinks } = await engineWithSinks();
    const order: string[] = [];
    const held = { scope: null as IGwenScope | null };
    await engine.use(plugin("P", order, { a: boomA }, held));
    await engine.unuse("P");
    expect([order, sinks.events.map((e) => e.error), held.scope?.cleanupCount]).toEqual([
      ["c", "b", "a"],
      [boomA],
      0,
    ]);
  });

  it("three throwing cleanups report the first and log the other two", async () => {
    const { engine, sinks } = await engineWithSinks();
    const order: string[] = [];
    const held = { scope: null as IGwenScope | null };
    await engine.use(plugin("P", order, { a: boomA, b: boomB, c: boomC }, held));
    await engine.unuse("P");
    const tag = `scope:${held.scope?.meta.id}`;
    expect([order, sinks.events.map((e) => e.error), loggedEntries(sinks.entries)]).toEqual([
      ["c", "b", "a"],
      [boomC],
      [
        [tag, { scopeType: "plugin", error: "Error: boom b" }],
        [tag, { scopeType: "plugin", error: "Error: boom a" }],
      ],
    ]);
  });

  it("stop runs every cleanup, and a second dispose after the throw returns without running one", async () => {
    const { engine } = await engineWithSinks();
    const order: string[] = [];
    const held = { scope: null as IGwenScope | null };
    await engine.use(plugin("P", order, { b: boomB }, held));
    await engine.stop();
    const again = attempt(() => held.scope?.dispose());
    expect([order, again]).toEqual([["c", "b", "a"], undefined]);
  });

  it("two engines report and log each their own scope failure, and a scope with no cleanup stays silent", async () => {
    const first = await engineWithSinks();
    const second = await engineWithSinks();
    const order: string[] = [];
    // The first engine holds a plugin with no cleanup, the second one a plugin that throws twice.
    await first.engine.use({ name: "P", setup() {} });
    await second.engine.use(plugin("P", order, { c: boomC, a: boomA }, { scope: null }));
    await first.engine.unuse("P");
    await second.engine.unuse("P");
    expect([
      first.sinks.events.length,
      logged(first.sinks.entries),
      order,
      second.sinks.events.map((e) => e.error),
      logged(second.sinks.entries),
    ]).toEqual([0, [], ["c", "b", "a"], [boomC], ["Error: boom a"]]);
  });
});

describe("scope tree dispose", () => {
  it("a child whose cleanup throws does not stop its sibling, the hooks or the parent cleanups", async () => {
    const { engine } = await engineWithSinks();
    const order: string[] = [];
    const parent = new GwenScope(engine, { type: "scene" });
    const first = new GwenScope(engine, { type: "actor" }, parent);
    const second = new GwenScope(engine, { type: "actor" }, parent);
    let ticks = 0;
    parent.hook("engine:update", () => {
      ticks += 1;
    });
    parent.onCleanup(() => order.push("parent"));
    first.onCleanup(() => order.push("first"));
    second.onCleanup(() => {
      order.push("second");
      throw boomB;
    });
    const thrown = attempt(() => parent.dispose());
    await engine.hooks.callHook("engine:update", 0);
    expect([thrown, order, ticks, parent.childCount, parent.cleanupCount]).toEqual([
      boomB,
      ["second", "first", "parent"],
      0,
      0,
      0,
    ]);
  });

  it("a child whose cleanup throws leaves its parent", async () => {
    const { engine } = await engineWithSinks();
    const parent = new GwenScope(engine, { type: "scene" });
    const child = new GwenScope(engine, { type: "actor" }, parent);
    child.onCleanup(() => {
      throw boomA;
    });
    const thrown = attempt(() => child.dispose());
    expect([thrown, parent.childCount, child.cleanupCount]).toEqual([boomA, 0, 0]);
  });

  it("a cleanup that disposes its own scope again does not run a cleanup twice after an earlier throw", async () => {
    const { engine, sinks } = await engineWithSinks();
    const order: string[] = [];
    const scope = new GwenScope(engine, { type: "plugin" });
    scope.onCleanup(() => order.push("last"));
    scope.onCleanup(() => {
      order.push("again");
      scope.dispose();
    });
    scope.onCleanup(() => {
      order.push("first");
      throw boomC;
    });
    const thrown = attempt(() => scope.dispose());
    expect([thrown, order, logged(sinks.entries)]).toEqual([boomC, ["first", "again", "last"], []]);
  });

  it("two child scopes that throw report the one disposed first and log the other", async () => {
    const { engine, sinks } = await engineWithSinks();
    const parent = new GwenScope(engine, { type: "scene" });
    const early = new GwenScope(engine, { type: "actor" }, parent);
    const late = new GwenScope(engine, { type: "actor" }, parent);
    early.onCleanup(() => {
      throw boomA;
    });
    late.onCleanup(() => {
      throw boomB;
    });
    const thrown = attempt(() => parent.dispose());
    expect([thrown, logged(sinks.entries)]).toEqual([boomB, ["Error: boom a"]]);
  });
});
