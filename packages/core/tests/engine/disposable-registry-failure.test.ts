/**
 * `DisposableRegistry.disposeAll()` runs every entry, rethrows the first error and logs each later
 * one with its name. `engine.stop()` disposes `engine.disposables`, so those errors reach the
 * logger providers of that engine.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";
import { createDisposable, DisposableRegistry } from "../../src/disposable.js";
import { createLogger } from "../../src/logger/gwen-logger.js";
import { recordConsoleErrors } from "../support/record-console-errors";
import type { GwenEngine } from "../../src/index";
import { createEngine as openEngine } from "../../src/node";

const MESSAGE = "disposable threw during disposeAll";
const engines: GwenEngine[] = [];

/** A real engine whose logger delivers into the returned entries. */
async function engineWithLog(): Promise<{ engine: GwenEngine; entries: GwenLogEntry[] }> {
  const entries: GwenLogEntry[] = [];
  const engine = await openEngine({
    logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
  });
  engines.push(engine);
  return { engine, entries };
}

afterEach(async () => {
  await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
});

/** The `[tag, payload]` of each entry written with `MESSAGE`. */
function logged(entries: GwenLogEntry[]): unknown[] {
  return entries
    .filter((entry) => entry.level === "error" && entry.message === MESSAGE)
    .map((entry) => [entry.tag, entry.payload]);
}

describe("engine.stop() with a disposable that throws", () => {
  it("rejects with the first error and delivers each later error to the engine logger providers", async () => {
    const first = await engineWithLog();
    const other = await engineWithLog();
    const boomA = new Error("boom a");
    const boomC = new Error("boom c");
    const order: string[] = [];
    for (const [name, error] of [
      ["a", boomA],
      ["b", undefined],
      ["c", boomC],
    ] as const) {
      first.engine.disposables.add(
        name,
        createDisposable(() => {
          order.push(name);
          if (error) throw error;
        }),
      );
    }

    await expect(first.engine.stop()).rejects.toBe(boomC);

    expect(order).toEqual(["c", "b", "a"]);
    expect(logged(first.entries)).toEqual([["disposables", { name: "a", error: String(boomA) }]]);
    expect(logged(other.entries)).toEqual([]);
  });
});

describe("DisposableRegistry.disposeAll() when an entry throws", () => {
  const boomA = new Error("boom a");
  const boomC = new Error("boom c");

  /** Entries `a`, `b`, `c` (disposed `c`, `b`, `a`). `fail` maps a name to the error it throws. */
  function fill(registry: DisposableRegistry, order: string[], fail: Record<string, Error>): void {
    for (const name of ["a", "b", "c"]) {
      registry.add(
        name,
        createDisposable(() => {
          order.push(name);
          const error = fail[name];
          if (error) throw error;
        }),
      );
    }
  }

  function attempt(fn: () => void): unknown {
    try {
      fn();
    } catch (error) {
      return error;
    }
    return undefined;
  }

  it("rethrows the first error and logs each later one with its name under the given logger", () => {
    const entries: GwenLogEntry[] = [];
    const logger = createLogger("host", {
      providers: [{ handle: (entry) => entries.push(entry) }],
    });
    const registry = new DisposableRegistry(logger);
    const order: string[] = [];
    fill(registry, order, { a: boomA, c: boomC });
    const thrown = attempt(() => registry.disposeAll());
    expect(order).toEqual(["c", "b", "a"]);
    expect(thrown).toBe(boomC);
    expect(entries.map((entry) => [entry.level, entry.tag, entry.message, entry.payload])).toEqual([
      [
        "error",
        "disposables",
        "disposable threw during disposeAll",
        { name: "a", error: String(boomA) },
      ],
    ]);
  });

  it("logs a later error to the console under the tag disposables when no logger is given", () => {
    const registry = new DisposableRegistry();
    const order: string[] = [];
    fill(registry, order, { a: boomA, c: boomC });
    const { result: thrown, calls } = recordConsoleErrors(() =>
      attempt(() => registry.disposeAll()),
    );
    expect(thrown).toBe(boomC);
    expect(calls).toEqual([
      ["[disposables]", "disposable threw during disposeAll", { name: "a", error: String(boomA) }],
    ]);
  });
});
