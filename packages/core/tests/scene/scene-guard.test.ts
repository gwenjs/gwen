/** @file `canEnter` guards: `deny`, `redirect`, and what a guarded navigation leaves behind. Real engines. */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type {
  AutoImport,
  GwenKit,
  GwenSceneOptions,
  SceneGuard,
  SceneGuardVerdict,
} from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { CoreErrorCodes } from "../../src/errors.generated.js";
import type { GwenEngine } from "../../src/index.js";
import sceneModule from "../../src/scene/module.js";
import { isRecord } from "../../src/utils/guards.js";
import * as sceneEntry from "../../src/scene-entry.js";
import { defineScene, onEnter, onExit } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

type Params = Record<string, unknown> | undefined;

// The verdicts as plain data: a guard test does not depend on the helpers `deny` and `redirect`.
const refuse = (message: string): SceneGuardVerdict => ({ kind: "deny", message });
const goTo = (scene: string, params?: Record<string, unknown>): SceneGuardVerdict =>
  params === undefined ? { kind: "redirect", scene } : { kind: "redirect", scene, params };

/** One call of a guard: the scene it guards, and the context it got. */
type Seen = readonly [string, Params, string | null];

/** A scene that logs its `onEnter` (with its params) and `onExit` into `log`. */
function logged(
  name: string,
  log: string[],
  options?: GwenSceneOptions,
  onParams?: (params: Params, from: string | null) => void,
): SceneFactory {
  return defineScene(
    name,
    () => {
      onEnter((params, info) => {
        log.push(`enter ${name}`);
        onParams?.(params, info?.from ?? null);
      });
      onExit(() => {
        log.push(`exit ${name}`);
      });
    },
    options,
  );
}

/** A guard that records its context into `seen` and answers `verdict`. */
function spy(name: string, seen: Seen[], verdict: ReturnType<SceneGuard> = true): SceneGuard {
  return ({ params, from }) => {
    seen.push([name, params, from]);
    return verdict;
  };
}

async function start(main: string, ...scenes: SceneFactory[]) {
  const engine = await boot();
  await startScenes(engine, manifestOf(...scenes), main);
  return { engine, navigator: navigatorOf(engine) };
}

function isKit(value: object): value is GwenKit {
  return "options" in value;
}

/** A kit that stores the auto-imports (the module contract is public: the test feeds it one). */
function recordingKit(stored: AutoImport[]): GwenKit {
  const proxy = new Proxy(
    { options: {} },
    {
      get(target, key) {
        if (key === "options") return target.options;
        if (key === "addAutoImports") return (rows: AutoImport[]) => void stored.push(...rows);
        return () => undefined;
      },
    },
  );
  if (!isKit(proxy)) throw new Error("recording kit is missing options");
  return proxy;
}

/** The state a refused navigation must leave as it was. */
function stateOf(engine: GwenEngine) {
  const navigator = navigatorOf(engine);
  return {
    current: navigator.current,
    stack: navigator.stack,
    history: navigator.history,
    holds: [...engine.time.simulationHoldReasons],
  };
}

describe("canEnter guards", () => {
  it("deny on replace changes nothing", async () => {
    const log: string[] = [];
    const { engine, navigator } = await start(
      "Home",
      logged("Home", log),
      logged("Hud", log, { overlay: "passthrough" }),
      logged("Locked", log, { canEnter: () => refuse("no key") }),
      logged("Gate", log, { canEnter: () => goTo("Locked") }),
    );
    log.length = 0;
    const before = stateOf(engine);

    const result = await navigator.replace("Locked");

    expect({ result, state: stateOf(engine), log }).toEqual({
      result: { ok: false, reason: "denied", message: "no key" },
      state: before,
      log: [],
    });

    // An overlay is open: a refusal is judged before it closes, a redirect that ends in a refusal too.
    await navigator.push("Hud");
    log.length = 0;
    const open = stateOf(engine);
    const denied = await navigator.replace("Locked");
    const redirected = await navigator.replace("Gate");

    expect({ open, denied, redirected, state: stateOf(engine), log }).toEqual({
      open: { current: "Home", stack: ["Home", "Hud"], history: ["Home"], holds: [] },
      denied: { ok: false, reason: "denied", message: "no key" },
      redirected: { ok: false, reason: "denied", message: "no key" },
      state: open,
      log: [],
    });
  });

  it("redirect enters the other scene with its params", async () => {
    const log: string[] = [];
    const seen: Seen[] = [];
    let loginEntry: readonly [Params, string | null] | undefined;
    const { navigator } = await start(
      "Home",
      logged("Home", log),
      logged("Secret", log, { canEnter: () => goTo("Login", { wanted: "stats" }) }),
      logged("Login", log, { canEnter: spy("Login", seen) }, (params, from) => {
        loginEntry = [params, from];
      }),
    );
    log.length = 0;

    const result = await navigator.replace("Secret");

    expect({ result, log, seen, loginEntry, current: navigator.current }).toEqual({
      result: { ok: true, scene: "Login", from: "Home" },
      log: ["exit Home", "enter Login"],
      seen: [["Login", { wanted: "stats" }, "Home"]],
      loginEntry: [{ wanted: "stats" }, "Home"],
      current: "Login",
    });
  });

  it("a guard gets the params and the scene in place", async () => {
    const seen: Seen[] = [];
    const log: string[] = [];
    const guarded = (name: string, options?: GwenSceneOptions) =>
      logged(name, log, { canEnter: spy(name, seen), ...options });
    const { navigator } = await start(
      "Start",
      guarded("Start"),
      guarded("Rep"),
      guarded("Pushed"),
      guarded("Panel", { overlay: "passthrough" }),
      guarded("Panel2", { overlay: "passthrough" }),
    );

    await navigator.replace("Rep", { r: 1 });
    await navigator.push("Pushed", { p: 1 });
    await navigator.push("Panel", { o: 1 });
    await navigator.push("Panel2", { o: 2 });
    await navigator.back(); // closes Panel2: no guard
    await navigator.back(); // closes Panel: no guard
    await navigator.back(); // re-enters Rep with the params of its history entry

    expect(seen).toEqual([
      ["Start", undefined, null],
      ["Rep", { r: 1 }, "Start"],
      ["Pushed", { p: 1 }, "Rep"],
      ["Panel", { o: 1 }, "Pushed"],
      ["Panel2", { o: 2 }, "Panel"],
      ["Rep", { r: 1 }, "Pushed"],
    ]);
  });

  it("an async guard is awaited", async () => {
    const { navigator } = await start(
      "Home",
      ...plainScenes("Home"),
      defineScene("Late", () => {}, {
        canEnter: async () => {
          await Promise.resolve();
          await Promise.resolve();
          return refuse("late");
        },
      }),
    );

    const result = await navigator.replace("Late");

    expect({ result, current: navigator.current }).toEqual({
      result: { ok: false, reason: "denied", message: "late" },
      current: "Home",
    });
  });

  it("a denied back and a denied overlay resolve denied", async () => {
    const log: string[] = [];
    const gate = { denyBack: false };
    const { engine, navigator } = await start(
      "Town",
      logged("Town", log, { canEnter: () => (gate.denyBack ? refuse("town is closed") : true) }),
      logged("House", log),
      logged("Menu", log, { overlay: "passthrough", canEnter: () => refuse("menu is closed") }),
    );
    await navigator.push("House");
    gate.denyBack = true;
    log.length = 0;
    const before = stateOf(engine);

    const back = await navigator.back();
    const menu = await navigator.push("Menu");

    expect({ back, menu, state: stateOf(engine), log }).toEqual({
      back: { ok: false, reason: "denied", message: "town is closed" },
      menu: { ok: false, reason: "denied", message: "menu is closed" },
      state: before,
      log: [],
    });
  });

  it("nine redirects reject SCENE_GUARD_LOOP, eight still enter", async () => {
    const log: string[] = [];
    /** `length` scenes redirect to the next one; the last of the chain is plain. */
    const chain = (prefix: string, length: number) =>
      Array.from({ length: length + 1 }, (_, index) =>
        logged(
          `${prefix}${index}`,
          log,
          index < length ? { canEnter: () => goTo(`${prefix}${index + 1}`) } : undefined,
        ),
      );
    const { navigator } = await start(
      "Home",
      logged("Home", log),
      ...chain("A", 8),
      ...chain("B", 9),
    );
    log.length = 0;

    const eight = await navigator.replace("A0");
    log.length = 0;
    const nine = await rejectionOf(navigator.replace("B0"));

    expect({ eight, nine, log, current: navigator.current }).toMatchObject({
      eight: { ok: true, scene: "A8", from: "Home" },
      nine: {
        code: CoreErrorCodes.SCENE_GUARD_LOOP,
        message: expect.stringContaining('canEnter redirected more than 8 times, last to "B9".'),
      },
      log: [],
      current: "A8",
    });
  });

  it("a redirected back rewrites the history entry", async () => {
    const gate = { redirectBack: false };
    const { navigator } = await start(
      "Town",
      defineScene("Town", () => {}, {
        canEnter: () => (gate.redirectBack ? goTo("Login") : true),
      }),
      ...plainScenes("House", "Login"),
    );
    await navigator.push("House");
    gate.redirectBack = true;

    const result = await navigator.back();

    expect({ result, current: navigator.current, history: navigator.history }).toEqual({
      result: { ok: true, scene: "Login", from: "House" },
      current: "Login",
      history: ["Login"],
    });
  });

  it("a redirect to an unknown scene or an overlay rejects, an overlay redirected to a scene is a push", async () => {
    const gate = { redirectBack: false };
    const log: string[] = [];
    const { engine, navigator } = await start(
      "Town",
      defineScene("Town", () => {}, {
        canEnter: () => (gate.redirectBack ? goTo("Panel") : true),
      }),
      logged("Hud", log, { overlay: "passthrough" }),
      logged("Panel", log, { overlay: "passthrough" }),
      logged("Settings", log, { overlay: "passthrough", canEnter: () => goTo("Login") }),
      ...plainScenes("House", "Login"),
      defineScene("Ghost", () => {}, { canEnter: () => goTo("Nowhere") }),
      defineScene("ToPanel", () => {}, { canEnter: () => goTo("Panel") }),
    );
    await navigator.push("Hud");
    log.length = 0;
    const open = stateOf(engine);

    const unknown = await rejectionOf(navigator.replace("Ghost"));
    const overlay = await rejectionOf(navigator.replace("ToPanel"));
    const unchanged = stateOf(engine);
    await navigator.back(); // closes Hud
    await navigator.push("House");
    gate.redirectBack = true;
    const fromBack = await rejectionOf(navigator.back());
    const pushed = await navigator.push("Settings");

    expect({ unknown, overlay, unchanged, fromBack, pushed, log }).toMatchObject({
      unknown: { code: CoreErrorCodes.SCENE_UNKNOWN },
      overlay: { code: CoreErrorCodes.SCENE_REPLACE_OVERLAY },
      unchanged: open,
      fromBack: { code: CoreErrorCodes.SCENE_REPLACE_OVERLAY },
      pushed: { ok: true, scene: "Login", from: "House" },
      log: ["exit Hud"],
    });
    expect({ stack: navigator.stack, history: navigator.history }).toEqual({
      stack: ["Login"],
      history: ["Town", "House", "Login"],
    });
  });

  it("two engines redirect five times at once without a loop", async () => {
    const hops = Array.from({ length: 6 }, (_, index) =>
      defineScene(`R${index}`, () => {}, {
        canEnter: async () => {
          await Promise.resolve();
          return index < 5 ? goTo(`R${index + 1}`) : true;
        },
      }),
    );
    const scenes = [...plainScenes("Home"), ...hops];
    const first = await start("Home", ...scenes);
    const second = await start("Home", ...scenes);

    const results = await Promise.all([
      rejectionOf(first.navigator.replace("R0")),
      rejectionOf(second.navigator.replace("R0")),
    ]);

    expect({ results, first: first.navigator.current, second: second.navigator.current }).toEqual({
      results: [
        { ok: true, scene: "R5", from: "Home" },
        { ok: true, scene: "R5", from: "Home" },
      ],
      first: "R5",
      second: "R5",
    });
  });

  it("a guarded main scene is denied or redirected at start", async () => {
    const log: string[] = [];
    const seen: Seen[] = [];
    let loginFrom: string | null | undefined;

    const denied = await boot();
    await startScenes(
      denied,
      manifestOf(logged("Locked", log, { canEnter: () => refuse("closed") })),
      "Locked",
    );

    const redirected = await boot();
    await startScenes(
      redirected,
      manifestOf(
        logged("Gate", log, { canEnter: () => goTo("Login") }),
        logged("Login", log, { canEnter: spy("Login", seen) }, (_params, from) => {
          loginFrom = from;
        }),
      ),
      "Gate",
    );

    expect({
      denied: stateOf(denied),
      redirected: stateOf(redirected),
      log,
      seen,
      loginFrom,
    }).toEqual({
      denied: { current: null, stack: [], history: [], holds: [] },
      redirected: { current: "Login", stack: ["Login"], history: ["Login"], holds: [] },
      log: ["enter Login"],
      seen: [["Login", undefined, null]],
      loginFrom: null,
    });
  });

  it("deny and redirect are values of the scene entry", async () => {
    const snapshot: unknown = JSON.parse(
      readFileSync(path.join(PACKAGE_ROOT, "public-api.snap.json"), "utf8"),
    );
    const entry = isRecord(snapshot) ? snapshot["./scene"] : undefined;
    const snapshotValues =
      isRecord(entry) && Array.isArray(entry.values)
        ? entry.values.filter((value): value is string => typeof value === "string")
        : [];
    const readme = readFileSync(path.join(PACKAGE_ROOT, "README.md"), "utf8");
    const readmeValues = /Values: (`defineScene`.*)/.exec(
      readme.slice(readme.indexOf("### `./scene`")),
    )?.[1];
    const imports: AutoImport[] = [];
    await sceneModule.setup({}, recordingKit(imports));
    const { deny, redirect } = sceneEntry;
    const named = (names: readonly string[]) =>
      names.filter((name) => name === "deny" || name === "redirect");

    expect({
      kinds: { deny: typeof sceneEntry.deny, redirect: typeof sceneEntry.redirect },
      verdicts:
        typeof deny === "function" && typeof redirect === "function"
          ? [deny(), deny("no key"), redirect("Login"), redirect("Login", { wanted: "stats" })]
          : [],
      snapshot: named(snapshotValues),
      readme: named((readmeValues ?? "").split(/[`, ]+/)),
      imports: named(imports.map((row) => row.name)),
    }).toStrictEqual({
      kinds: { deny: "function", redirect: "function" },
      verdicts: [
        { kind: "deny" },
        { kind: "deny", message: "no key" },
        { kind: "redirect", scene: "Login" },
        { kind: "redirect", scene: "Login", params: { wanted: "stats" } },
      ],
      snapshot: ["deny", "redirect"],
      readme: ["deny", "redirect"],
      imports: ["deny", "redirect"],
    });
  });
});
