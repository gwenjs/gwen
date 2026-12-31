// @vitest-environment happy-dom
/** Only the latest read of a kept file counts. Real modules, each held until the test ends it. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { wasRead, watchFileReads } from "../src/hmr/file-errors.js";
import { savedPageErrors } from "../src/hmr/page-errors.js";
import type { HotLike } from "../src/hmr/runtime.js";

interface Gate {
  readonly end: (version: string) => void;
  readonly fail: (thrown: unknown) => void;
}

declare global {
  /** Each run of a module of this file waits for what the test gives it. */
  var __heldRead: (() => Promise<string>) | undefined;
}

const gates: Gate[] = [];
/** The page listens to Vite's `beforeUpdate` once, for all the files of this suite. */
const beforeUpdate: ((payload: unknown) => void)[] = [];
const stops: (() => void)[] = [];
/** The Vite base of these reads: the module is in the URL, the path of the file in its comment. */
const BASE = "data:text/javascript,export const version = await globalThis.__heldRead();//";

beforeAll(() => {
  globalThis.__heldRead = () =>
    new Promise((end, fail) => {
      gates.push({ end, fail });
    });
  vi.stubGlobal("location", { href: "file:///" });
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  gates.length = 0;
  document.body.innerHTML = "";
  for (const strip of document.querySelectorAll("html > div")) strip.remove();
});

afterAll(() => {
  vi.unstubAllGlobals();
  globalThis.__heldRead = undefined;
});

/** A file that a save could not read, so it is kept, and what reading it again does. */
function kept(name: string) {
  const file = `src/${name}.mjs`;
  const sent: Array<[string, unknown]> = [];
  const handlers = new Map<string, (payload: unknown) => void>();
  const hot: HotLike = {
    accept() {},
    on: (event, cb) => {
      if (event === "vite:beforeUpdate") beforeUpdate.push(cb);
      else handlers.set(event, cb);
    },
    send: (event, data) => void sent.push([event, data]),
  };
  const applied: unknown[] = [];
  const swap = async (next: Record<string, unknown>): Promise<void> => {
    if (wasRead(file, next, swap)) applied.push(next.version);
  };
  stops.push(watchFileReads(hot, BASE));
  // Forgotten at the end: a kept file is read again at each update of the next tests.
  stops.push(() => void wasRead(file, {}, swap));
  wasRead(file, undefined, swap);
  const path = `/${file}`;
  /** What the server and Vite send for a save of `saved`, in an update that names `named`. */
  const send = (timestamp: number, named: string, saved: string): void => {
    handlers.get("gwen:saved")?.({ timestamp, urls: [saved] });
    const updates = [{ type: "js-update", path: named, acceptedPath: named, timestamp }];
    for (const before of beforeUpdate) before({ updates });
    handlers.get("vite:afterUpdate")?.({ updates });
  };
  /** An update that names the file: it is read at `timestamp`. */
  const update = (timestamp: number, saved = path): void => send(timestamp, path, saved);
  /** A save of another file, which accepts its own update. */
  const other = (timestamp: number, saved: string): void => send(timestamp, saved, saved);
  /** Wait for the read of `timestamp` to end, and for what follows it. */
  const ended = async (timestamp: number): Promise<void> => {
    const url = new URL(`${BASE.slice(0, -1)}${path}?t=${timestamp}`, "file:///").href;
    await import(/* @vite-ignore */ url).catch(() => {});
    await new Promise((done) => setTimeout(done));
  };
  const reported = () => sent.filter(([event]) => event === "gwen:hmr-report");
  return { swap, applied, update, other, ended, reported };
}

const reading = (count: number) => vi.waitFor(() => expect(gates).toHaveLength(count));

/** The first line of each message on the page. */
const titles = () =>
  [...document.querySelectorAll("[role=alert] span")].map(
    (span) => span.textContent?.split("\n")[0],
  );

/** A click on the message whose first line is `title`. */
const closeMessage = (title: string): void => {
  const spans = [...document.querySelectorAll<HTMLElement>("[role=alert] span")];
  spans.find((span) => span.textContent?.split("\n")[0] === title)?.click();
};

describe("a file read again", () => {
  it("a read that ends after a newer save does not apply", async () => {
    const file = kept("overtaken");
    file.update(1);
    await reading(1);
    // Vite read the newer save itself.
    await file.swap({ version: "newer" });
    gates[0]?.end("older");
    await file.ended(1);
    expect(file.applied).toEqual(["newer"]);
  });

  it("two reads in flight apply only the newest", async () => {
    const file = kept("twice");
    file.update(1);
    await reading(1);
    file.update(2);
    await reading(2);
    gates[0]?.end("1");
    await file.ended(1);
    expect(file.applied).toEqual([]);
    gates[1]?.end("2");
    await file.ended(2);
    expect(file.applied).toEqual(["2"]);
  });

  it("a late failed read says nothing once applied", async () => {
    const file = kept("late-failure");
    file.update(1);
    await reading(1);
    await file.swap({ version: "newer" });
    gates[0]?.fail(new Error("late boom"));
    await file.ended(1);
    expect(document.querySelectorAll("[role=alert]")).toHaveLength(0);
    expect(file.reported()).toEqual([]);
  });

  it("two files with one thrown value are each named", async () => {
    const first = kept("first");
    const second = kept("second");
    // Both files import one module that throws: the browser hands each read the same thrown value.
    first.update(1);
    await reading(1);
    second.update(1);
    await reading(2);
    for (const gate of gates) gate.fail("shared boom");
    await first.ended(1);
    await second.ended(1);
    expect(titles()).toEqual(["file src/first.mjs", "file src/second.mjs"]);
  });

  it("a swap of a file of its stack leaves the file named", async () => {
    const file = kept("stacked");
    file.update(1);
    await reading(1);
    const thrown = new Error("stacked boom");
    thrown.stack = "Error: stacked boom\n    at http://localhost/src/actors/used.ts:1:1";
    gates[0]?.fail(thrown);
    await file.ended(1);
    const swapped = { status: "applied", kind: "actor", name: "used", count: 1 } as const;
    savedPageErrors(swapped, "src/actors/used.ts");
    expect(titles()).toContain("file src/stacked.mjs");
  });

  it.each([
    ["a save of a file of its stack", "stack-save", "other"],
    ["an update that names it after a save of another file", "importer", "update"],
  ] as const)("a closed message stays closed at %s", async (_, name, how) => {
    const file = kept(name);
    const title = `file src/${name}.mjs`;
    const saved = `/src/util/${name}-check.mjs`;
    const thrown = (): Error => {
      const error = new Error(`${name} boom`);
      error.stack = `Error: ${name} boom\n    at http://localhost${saved}:1:1`;
      return error;
    };
    file.update(1);
    await reading(1);
    gates[0]?.fail(thrown());
    await file.ended(1);
    expect(titles()).toContain(title);
    closeMessage(title);

    if (how === "other") file.other(2, saved);
    else file.update(2, saved);
    await reading(2);
    gates[1]?.fail(thrown());
    await file.ended(2);
    expect(titles()).not.toContain(title);
  });
});
