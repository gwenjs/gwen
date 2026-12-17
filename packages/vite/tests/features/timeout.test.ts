// gwen:features — the scan has an idle limit. Real Vite builds, a virtual clock, no sleep.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { build } from "../isolated-server.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

const LIMIT = 1_000;
const CODE = "VITE:FEATURE_SCAN_TIMEOUT";
/** A build that never ends is a failure: every test here gets this long. */
const TIMEOUT = 20_000;
/** A hang guard, not a clock of the scan: a build still open after this long is reported as hung. */
const HANG_MS = 2_000;

interface Timer {
  readonly at: number;
  readonly fn: () => void;
  state: "live" | "cleared" | "fired";
}

/**
 * A virtual-time scheduler. Time moves only with `advance(ms)`, which fires the due timers in
 * order, each at its own due time. A timer set while firing is fired too if it is due.
 */
class VirtualClock {
  time = 10_000;
  readonly timers: Timer[] = [];
  maxLive = 0;
  readonly armed: Promise<void>;
  private readonly onSet: (() => void)[] = [];

  constructor() {
    this.armed = this.nextSet();
  }

  nextSet(): Promise<void> {
    return new Promise<void>((resolve) => this.onSet.push(resolve));
  }

  now = (): number => this.time;

  set = (fn: () => void, ms: number): object => {
    const timer: Timer = { at: this.time + ms, fn, state: "live" };
    this.timers.push(timer);
    this.maxLive = Math.max(this.maxLive, this.live());
    for (const resolve of this.onSet.splice(0)) resolve();
    return timer;
  };

  clear = (handle: object): void => {
    for (const timer of this.timers)
      if (timer === handle && timer.state === "live") timer.state = "cleared";
  };

  live(): number {
    return this.timers.filter((timer) => timer.state === "live").length;
  }

  advance(ms: number): void {
    const target = this.time + ms;
    for (;;) {
      let next: Timer | undefined;
      for (const timer of this.timers) {
        if (
          timer.state === "live" &&
          timer.at <= target &&
          (next === undefined || timer.at < next.at)
        )
          next = timer;
      }
      if (next === undefined) break;
      this.time = Math.max(this.time, next.at);
      next.state = "fired";
      next.fn();
    }
    this.time = target;
  }
}

let root = "";
let run = 0;
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};
const idOf = (rel: string): string => path.join(root, rel);

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-features-timeout-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  // Stands for the engine: a module that reads the flags the scan decides.
  write(
    "engine/flags.js",
    [
      `const SCENES = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;`,
      `export const report = () => ({ SCENES });`,
    ].join("\n"),
  );
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const MAIN = `export { report } from "./engine/flags.js";\n`;

function scanning(clock: VirtualClock): ReturnType<typeof gwenFeaturesPlugin> {
  return gwenFeaturesPlugin(() => undefined, { limit: LIMIT, clock });
}

/** Builds `main.js` with the plugin and the other plugins. */
async function buildMain(
  plugin: ReturnType<typeof gwenFeaturesPlugin>,
  others: readonly Plugin[] = [],
): Promise<void> {
  run += 1;
  let guard: ReturnType<typeof setTimeout> | undefined;
  const hung = new Promise<never>((_resolve, reject) => {
    guard = setTimeout(() => reject(new Error("the build hung: the scan never ended")), HANG_MS);
  });
  try {
    await Promise.race([
      build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [plugin, ...others],
        build: {
          outDir: path.join(root, `dist-${run}`),
          minify: false,
          lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
        },
      }),
      hung,
    ]);
  } finally {
    clearTimeout(guard);
  }
}

/** `main.js` waits for the module that reads a flag, and that module waits for `main.js`. */
const loadsFlags: Plugin = {
  name: "test:load-flags",
  async transform(_code, id) {
    if (id === idOf("main.js")) await this.load({ id: idOf("engine/flags.js") });
    return null;
  },
};

/** The failure of a build, or `undefined` when it passed. */
async function failureOf(attempt: Promise<void>): Promise<unknown> {
  try {
    await attempt;
    return undefined;
  } catch (error) {
    return error;
  }
}

/** The error of the plugin: Vite wraps it in an aggregate whose `errors` hold the plugin errors. */
function pluginError(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return error;
  if ("errors" in error && Array.isArray(error.errors)) return error.errors[0];
  return error;
}
const codeOf = (error: unknown): unknown => {
  const inner = pluginError(error);
  return typeof inner === "object" && inner !== null && "pluginCode" in inner
    ? inner.pluginCode
    : undefined;
};
const messageOf = (error: unknown): string => {
  const inner = pluginError(error);
  return inner instanceof Error ? inner.message : "";
};

/** A chain `main.js -> c1 -> c2 -> c3` whose loads each take `gaps[k]` of virtual time. */
function chain(clock: VirtualClock, gaps: readonly number[]): Plugin {
  write("main.js", `${MAIN}export * from "./c1.js";\n`);
  write("c1.js", `export * from "./c2.js";\n`);
  write("c2.js", `export * from "./c3.js";\n`);
  write("c3.js", `export const c3 = 3;\n`);
  return {
    name: "test:chain",
    async load(id) {
      const step = ["c1.js", "c2.js", "c3.js"].findIndex((name) => id === idOf(name));
      if (step === -1) return null;
      // The module that reads a flag waits first: the idle time is measured while it waits.
      await clock.armed;
      clock.advance(gaps[step] ?? 0);
      return null;
    },
  };
}

describe("gwen:features — the idle limit of the scan", { timeout: TIMEOUT }, () => {
  it("a plugin calling this.load on a waiting module fails the build with VITE:FEATURE_SCAN_TIMEOUT", async () => {
    const clock = new VirtualClock();
    write("main.js", MAIN);
    void clock.armed.then(() => clock.advance(LIMIT));
    const failure = await failureOf(buildMain(scanning(clock), [loadsFlags]));
    expect(codeOf(failure)).toBe(CODE);
  });

  it("the timeout message names the pending module and the waiting module", async () => {
    const clock = new VirtualClock();
    write("main.js", MAIN);
    void clock.armed.then(() => clock.advance(LIMIT));
    const failure = await failureOf(buildMain(scanning(clock), [loadsFlags]));
    const message = messageOf(failure);
    expect(message).toContain(`pending: ${idOf("main.js")}`);
    expect(message).toContain(`waiting: ${idOf("engine/flags.js")}`);
  });

  it("gaps of limit-1 over a total above the limit pass and a stall of limit+1 fails", async () => {
    const slow = new VirtualClock();
    const plugin = scanning(slow);
    await buildMain(plugin, [chain(slow, [LIMIT - 1, LIMIT - 1, LIMIT - 1])]);
    expect(plugin.api?.flags().get("scenes")).toBe(false);
    expect(slow.time).toBeGreaterThan(10_000 + LIMIT);
    // The same chain with a last gap of limit+1 fails, and the idle time of exactly the limit too.
    const codes: Record<string, unknown> = {};
    for (const last of [LIMIT, LIMIT + 1]) {
      const clock = new VirtualClock();
      const failure = await failureOf(
        buildMain(scanning(clock), [chain(clock, [LIMIT - 1, LIMIT - 1, last])]),
      );
      codes[String(last)] = codeOf(failure);
    }
    expect(codes).toEqual({ [String(LIMIT)]: CODE, [String(LIMIT + 1)]: CODE });
  });

  it("no timer without a flag reader and one live timer with two waiting modules", async () => {
    const idle = new VirtualClock();
    write("main.js", `export const x = 1;\n`);
    await buildMain(scanning(idle));
    expect(idle.timers).toHaveLength(0);
    // Two modules wait while a third one is still to be read: the first one arms the timer, the
    // second one finds it live.
    const clock = new VirtualClock();
    const events: string[] = [];
    const set = clock.set;
    clock.set = (fn, ms) => {
      events.push("set");
      return set(fn, ms);
    };
    const reader = (name: string): string =>
      `export const ${name} = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;\n`;
    write("main.js", `export * from "./a.js";\nexport * from "./b.js";\nexport * from "./c.js";\n`);
    write("a.js", reader("a"));
    write("b.js", reader("b"));
    write("c.js", `export const c = 3;\n`);
    let reachedB = (): void => undefined;
    const bReached = new Promise<void>((resolve) => (reachedB = resolve));
    const spy: Plugin = {
      name: "test:order",
      enforce: "pre",
      moduleParsed(info) {
        events.push(`parsed:${path.basename(info.id)}`);
      },
      transform(_code, id) {
        if (id === idOf("b.js")) reachedB();
        return null;
      },
      // c.js is read only once b.js reached the scan: both readers wait before the scan can end.
      async load(id) {
        if (id !== idOf("c.js")) return null;
        await bReached;
        await new Promise<void>((resolve) => setImmediate(resolve));
        return null;
      },
    };
    await buildMain(scanning(clock), [spy]);
    expect(clock.timers).toHaveLength(1);
    expect(clock.maxLive).toBe(1);
    expect(events.indexOf("set")).toBeLessThan(events.indexOf("parsed:a.js"));
    expect(events.indexOf("set")).toBeLessThan(events.indexOf("parsed:b.js"));
  });

  it("after the timeout no module waits and the same plugin builds again", async () => {
    const clock = new VirtualClock();
    const plugin = scanning(clock);
    write("main.js", MAIN);
    void clock.armed.then(() => clock.advance(LIMIT));
    expect(codeOf(await failureOf(buildMain(plugin, [loadsFlags])))).toBe(CODE);
    expect(plugin.api?.flags().size).toBe(0);
    await buildMain(plugin);
    expect(plugin.api?.flags().get("scenes")).toBe(false);
  });

  it("every timer handle is cleared after success, timeout and another failure, and a stale fire spares the next build", async () => {
    const clock = new VirtualClock();
    const plugin = scanning(clock);
    // Success: two modules read a flag, so the first one waits for the second and arms the timer.
    write("main.js", `export * from "./a.js";\nexport * from "./b.js";\n`);
    write(
      "a.js",
      `export const a = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;\n`,
    );
    write(
      "b.js",
      `export const b = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;\n`,
    );
    await buildMain(plugin);
    expect(clock.timers.length).toBeGreaterThan(0);
    expect(clock.live()).toBe(0);
    const stall = new VirtualClock();
    const stalled = scanning(stall);
    void stall.armed.then(() => stall.advance(LIMIT));
    expect(codeOf(await failureOf(buildMain(stalled, [loadsFlags])))).toBe(CODE);
    expect(stall.live()).toBe(0);
    // Another failure: a module the scan cannot parse, while the engine module waits. One plugin
    // object and one clock from here: the next build starts on the state of the failed one.
    const shared = new VirtualClock();
    const same = scanning(shared);
    write("main.js", `${MAIN}import "./broken.js";\n`);
    write(
      "broken.js",
      `import { defineScene } from "@gwenjs/core/scene";\nexport const Menu = defineScene(;\n`,
    );
    // The broken module is held until the engine module waits, so a timer exists to be cleared.
    const holdBroken: Plugin = {
      name: "test:hold-broken",
      async load(id) {
        if (id === idOf("broken.js")) await shared.armed;
        return null;
      },
    };
    expect(await failureOf(buildMain(same, [holdBroken]))).toBeInstanceOf(Error);
    expect(shared.timers.length).toBeGreaterThan(0);
    expect(shared.live()).toBe(0);
    // A handle of the failed build fires during the next build: it neither arms nor aborts.
    const stale = shared.timers[0];
    write("main.js", `${MAIN}import "./other.js";\n`);
    write("other.js", `export const other = 1;\n`);
    const setsBefore = shared.timers.length;
    let setsAtFire = -1;
    let setsAfterFire = -1;
    const fireStale: Plugin = {
      name: "test:fire-stale",
      async transform(_code, id) {
        if (id !== idOf("other.js")) return null;
        // The engine module waits: the new build holds a live timer. Then the old handle fires.
        if (shared.timers.length === setsBefore) await shared.nextSet();
        setsAtFire = shared.timers.length;
        stale?.fn();
        setsAfterFire = shared.timers.length;
        return null;
      },
    };
    await buildMain(same, [fireStale]);
    expect(setsAtFire).toBe(setsBefore + 1);
    expect(setsAfterFire).toBe(setsAtFire);
    expect(same.api?.flags().get("scenes")).toBe(false);
    expect(shared.live()).toBe(0);
  });
});
