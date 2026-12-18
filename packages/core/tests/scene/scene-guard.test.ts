/** @file `canEnter` guards: `deny`, `redirect`, and what a guarded navigation leaves behind. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenSceneOptions, SceneGuard, SceneGuardVerdict } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { CoreErrorCodes } from "../../src/errors.generated.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene, onEnter, onExit } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import {
  boot,
  gate,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

type Params = Record<string, unknown> | undefined;

// The verdicts as plain data: a guard test does not depend on the helpers `deny` and `redirect`.
const refuse = (message: string): SceneGuardVerdict => ({ kind: "deny", message });
const goTo = (scene: string, params?: Record<string, unknown>): SceneGuardVerdict =>
  params === undefined ? { kind: "redirect", scene } : { kind: "redirect", scene, params };

type Seen = readonly [string, Params, string | null];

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
    for (let back = 0; back < 3; back++) await navigator.back(); // 2 overlays (no guard), then Rep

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
    const late = defineScene("Late", () => {}, {
      canEnter: async () => (await Promise.resolve(), refuse("late")),
    });
    const { navigator } = await start("Home", ...plainScenes("Home"), late);

    expect(await navigator.replace("Late")).toEqual({
      ok: false,
      reason: "denied",
      message: "late",
    });
  });

  it("a guard still pending when the engine stops resolves stopped", async () => {
    const log: string[] = [];
    const [reached, hold] = [gate(), gate()];
    const { engine, navigator } = await start(
      "Home",
      logged("Home", log),
      defineScene("Next", () => {}, {
        canEnter: async () => {
          reached.open();
          await hold.promise;
          return undefined;
        },
      }),
    );
    const pending = navigator.replace("Next");
    await reached.promise;

    const stopping = engine.stop();
    hold.open();
    await stopping;

    expect({ result: await pending, log }).toEqual({
      result: { ok: false, reason: "stopped" },
      log: ["enter Home", "exit Home"],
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
    const eight = await navigator.replace("A0");
    const nine = await rejectionOf(navigator.replace("B0"));

    expect({ eight, nine, current: navigator.current }).toMatchObject({
      eight: { ok: true, scene: "A8", from: "Home" },
      nine: {
        code: CoreErrorCodes.SCENE_GUARD_LOOP,
        message: expect.stringContaining('canEnter redirected more than 8 times, last to "B9".'),
      },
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
    const { navigator } = await start(
      "Town",
      defineScene("Town", () => {}, {
        canEnter: () => (gate.redirectBack ? goTo("Panel") : true),
      }),
      defineScene("Panel", () => {}, { overlay: "passthrough" }),
      defineScene("Settings", () => {}, { overlay: "passthrough", canEnter: () => goTo("Login") }),
      ...plainScenes("House", "Login"),
      defineScene("Ghost", () => {}, { canEnter: () => goTo("Nowhere") }),
      defineScene("ToPanel", () => {}, { canEnter: () => goTo("Panel") }),
    );

    const unknown = await rejectionOf(navigator.replace("Ghost"));
    const overlay = await rejectionOf(navigator.replace("ToPanel"));
    await navigator.push("House");
    gate.redirectBack = true;
    const fromBack = await rejectionOf(navigator.back());
    const pushed = await navigator.push("Settings");

    expect({ unknown, overlay, fromBack, pushed }).toMatchObject({
      unknown: { code: CoreErrorCodes.SCENE_UNKNOWN },
      overlay: { code: CoreErrorCodes.SCENE_REPLACE_OVERLAY },
      fromBack: { code: CoreErrorCodes.SCENE_REPLACE_OVERLAY },
      pushed: { ok: true, scene: "Login", from: "House" },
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
      first.navigator.replace("R0"),
      second.navigator.replace("R0"),
    ]);

    expect(results).toEqual([
      { ok: true, scene: "R5", from: "Home" },
      { ok: true, scene: "R5", from: "Home" },
    ]);
  });
});
