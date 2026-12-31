// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, defineLayout, definePrefab } from "@gwenjs/core/actor";
import { createEngine } from "@gwenjs/core/node";
import { defineScene } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPluginHot } from "@gwenjs/schema";
import {
  applyHotUpdate,
  applyPluginUpdate,
  persistReload,
  recordNoBoundary,
  reloadCodeOf,
  requestReload,
  showStoredReload,
  type HotLike,
} from "../src/hmr/runtime.js";

declare const __GWEN_DEV__: boolean;

declare module "@gwenjs/schema" {
  interface GwenPluginRegistry {
    P784Local: {};
    P784Base: { readonly extensionApi: { readonly major: number } };
  }
}

interface Recorded {
  readonly sent: Array<[string, unknown]>;
  readonly handlers: Map<string, (payload: unknown) => void>;
}

function fakeHot(): HotLike & Recorded {
  const sent: Array<[string, unknown]> = [];
  const handlers = new Map<string, (payload: unknown) => void>();
  return {
    sent,
    handlers,
    accept() {},
    on(event, cb) {
      handlers.set(event, cb);
    },
    send(event, data) {
      sent.push([event, data]);
    },
  };
}

const reload = {
  code: "VITE:HMR_SCENE_SET_CHANGED",
  file: "src/scenes/menu.ts",
  reason: "the scene set changed",
} as const;

type Running = Awaited<ReturnType<typeof createEngine>>;
const engines: Running[] = [];
let reloads = 0;
let warns: string[] = [];

function infoLine(): string {
  return vi.mocked(console.info).mock.calls.map(String).join("\n");
}

function storedReload(): unknown {
  return JSON.parse(sessionStorage.getItem("gwen:hmr-reload") ?? "null") as unknown;
}

async function openEngine(): Promise<Running> {
  const engine = await createEngine({ maxEntities: 32 });
  engines.push(engine);
  return engine;
}

function logged(name: string, log: string[], tag: string) {
  return definePlugin(() => ({
    name,
    setup() {
      log.push(`${tag} setup`);
    },
    teardown() {
      log.push(`${tag} teardown`);
    },
  }));
}

function loggedHot(name: string, log: string[], tag: string, hot: GwenPluginHot) {
  return definePlugin(() => ({
    name,
    setup() {
      log.push(`${tag} setup`);
    },
    teardown() {
      log.push(`${tag} teardown`);
    },
    hot,
  }));
}

beforeEach(() => {
  sessionStorage.clear();
  reloads = 0;
  warns = [];
  vi.stubGlobal("location", {
    href: "http://localhost:5173/",
    // happy-dom evaluates `new URL(path, location)` while the WASM factory loads.
    toString() {
      return "http://localhost:5173/";
    },
    reload: () => {
      reloads += 1;
    },
  });
  vi.spyOn(console, "warn").mockImplementation((line: unknown) => {
    warns.push(String(line));
  });
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(async () => {
  const pending = engines.splice(0);
  try {
    for (const engine of pending) await engine.stop();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

describe("virtual:gwen/hmr", () => {
  it.each([
    ["engine-not-running", "VITE:HMR_ENGINE_NOT_RUNNING"],
    ["component-layout-changed", "VITE:HMR_COMPONENT_LAYOUT_CHANGED"],
    ["scene-set-changed", "VITE:HMR_SCENE_SET_CHANGED"],
    ["plugin-in-use", "VITE:HMR_PLUGIN_IN_USE"],
    ["extension-api-mismatch", "VITE:HMR_EXTENSION_API_MISMATCH"],
    ["plugin-swap-failed", "VITE:HMR_PLUGIN_SWAP_FAILED"],
  ] as const)("the reason %s maps to %s", (reason, code) => {
    expect(reloadCodeOf(reason)).toBe(code);
  });

  it("the reload reason router-changed maps to no code", () => {
    const lax: { code(reason: string): unknown } = { code: reloadCodeOf };
    expect(lax.code("router-changed")).toBeUndefined();
  });

  it.each([
    ["VITE:HMR_EXTENSION_API_MISMATCH", "/api/errors#vite-hmr-extension-api-mismatch"],
    ["VITE:HMR_PLUGIN_SWAP_FAILED", "/api/errors#vite-hmr-plugin-swap-failed"],
  ] as const)(
    "showStoredReload prints the fix and the docs anchor of VITE:HMR_EXTENSION_API_MISMATCH and VITE:HMR_PLUGIN_SWAP_FAILED (%s)",
    (code, anchor) => {
      const stored = { code, file: "src/plugin.ts", reason: "the swap stopped" };
      sessionStorage.setItem("gwen:hmr-reload", JSON.stringify(stored));
      showStoredReload();
      const line = warns.join("\n");
      expect(line).toContain(anchor);
      expect(line).toContain("\nFix: ");
    },
  );

  it("requestReload persists the reason, sends it and reloads, in that order", () => {
    const hot = fakeHot();
    const order: string[] = [];
    vi.stubGlobal("location", {
      reload: () => {
        order.push(`reload:${sessionStorage.getItem("gwen:hmr-reload") !== null}`);
      },
    });
    requestReload(hot, reload);
    expect(JSON.parse(sessionStorage.getItem("gwen:hmr-reload") ?? "null")).toEqual(reload);
    expect(warns).toEqual([]);
    expect(hot.sent).toEqual([["gwen:hmr-report", reload]]);
    expect(order).toEqual(["reload:true"]);
  });

  it("requestReload does not warn before the reload and the next load warns once", () => {
    const hot = fakeHot();
    requestReload(hot, reload);
    expect(warns).toEqual([]);
    showStoredReload();
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain(
      "[GWEN HMR] full reload — the scene set changed (src/scenes/menu.ts)",
    );
    expect(warns[0]).toContain("\nFix: ");
    expect(warns[0]).toContain("(VITE:HMR_SCENE_SET_CHANGED)");
    expect(warns[0]).toContain("/api/errors#vite-hmr-scene-set-changed");
    showStoredReload();
    expect(warns).toHaveLength(1);
  });

  it.each(["VITE:HMR_MODULE_CHANGED", "VITE:HMR_CONFIG_CHANGED"] as const)(
    "a %s payload is stored and sent, does not reload, and the next load warns once",
    (code) => {
      const hot = fakeHot();
      const payload = { code, file: "gwen.config.ts", reason: "gwen.config.ts changed" };
      persistReload(hot, payload);
      expect(storedReload()).toEqual(payload);
      expect(warns).toEqual([]);
      expect(hot.sent).toEqual([["gwen:hmr-report", payload]]);
      expect(reloads).toBe(0);
      showStoredReload();
      expect(warns).toHaveLength(1);
      expect(warns[0]).toContain(
        "[GWEN HMR] full reload — gwen.config.ts changed (gwen.config.ts)",
      );
      expect(warns[0]).toContain(`(${code})`);
      expect(warns[0]).not.toContain("The page reloads");
    },
  );

  it("vite:beforeFullReload stores HMR_NO_BOUNDARY with the path when no reason is stored, and keeps a stored reason", () => {
    const hot = fakeHot();
    recordNoBoundary(hot, "/src/helper.ts");
    expect(JSON.parse(sessionStorage.getItem("gwen:hmr-reload") ?? "null")).toEqual({
      code: "VITE:HMR_NO_BOUNDARY",
      file: "/src/helper.ts",
      reason: expect.any(String),
    });
    sessionStorage.setItem("gwen:hmr-reload", JSON.stringify(reload));
    recordNoBoundary(hot, "/src/other.ts");
    expect(JSON.parse(sessionStorage.getItem("gwen:hmr-reload") ?? "null")).toEqual(reload);
    expect(hot.sent).toHaveLength(1);
  });

  it("recordNoBoundary sends the reload to the dev server", () => {
    const hot = fakeHot();
    recordNoBoundary(hot, "/src/helper.ts");
    expect(hot.sent).toEqual([
      [
        "gwen:hmr-report",
        {
          code: "VITE:HMR_NO_BOUNDARY",
          file: "/src/helper.ts",
          reason: "no module accepted this update",
        },
      ],
    ]);
    expect(warns).toEqual([]);
    recordNoBoundary(hot, "/src/helper.ts");
    expect(hot.sent).toHaveLength(1);
  });

  it("applyHotUpdate with next undefined swaps nothing, with a changed next it reloads", async () => {
    const hot = fakeHot();
    const Pos = defineComponent({ name: "P784Pos", schema: { x: Types.f32 } });
    const Grown = defineComponent({ name: "P784Pos", schema: { x: Types.f32, z: Types.f32 } });
    await applyHotUpdate(hot, { Pos: ["component", Pos] }, undefined);
    expect(hot.sent).toEqual([]);
    expect(reloads).toBe(0);
    expect(sessionStorage.length).toBe(0);
    await applyHotUpdate(hot, { Pos: ["component", Pos] }, { Pos: Grown });
    expect(reloads).toBe(1);
  });

  it("a component whose layout changed reloads with HMR_COMPONENT_LAYOUT_CHANGED", async () => {
    const hot = fakeHot();
    const before = defineComponent({ name: "P784Body", schema: { x: Types.f32 } });
    const after = defineComponent({ name: "P784Body", schema: { x: Types.f32, y: Types.f32 } });
    await applyHotUpdate(
      hot,
      { Body: ["component", before] },
      { Body: after },
      "src/components/body.ts",
    );
    const stored = JSON.parse(sessionStorage.getItem("gwen:hmr-reload") ?? "null");
    expect(stored).toMatchObject({
      code: "VITE:HMR_COMPONENT_LAYOUT_CHANGED",
      file: "src/components/body.ts",
      reason: expect.stringContaining('field "y" added'),
    });
    expect(warns).toEqual([]);
    showStoredReload();
    expect(warns[0]).toContain('field "y" added (src/components/body.ts)');
    expect(reloads).toBe(1);
  });

  it("an unchanged component applies with one applied line naming kind, name, count and reset", async () => {
    const hot = fakeHot();
    const before = defineComponent({ name: "P784Same", schema: { x: Types.f32 } });
    const after = defineComponent({ name: "P784Same", schema: { x: Types.f32 } });
    await applyHotUpdate(hot, { Same: ["component", before] }, { Same: after });
    expect(reloads).toBe(0);
    const line = vi.mocked(console.info).mock.calls.map(String).join("\n");
    expect(line).toContain("[GWEN HMR] applied component P784Same (0) — reset: ");
    expect(hot.sent[0]?.[0]).toBe("gwen:hmr-report");
  });

  it("a component export without a _fields array is not compared and reloads as a changed kind", async () => {
    const hot = fakeHot();
    const before = defineComponent({ name: "P1194Plain", schema: { x: Types.f32 } });
    await applyHotUpdate(
      hot,
      { Plain: ["component", before] },
      { Plain: { name: "P1194Plain" } },
      "src/components/plain.ts",
    );
    expect(storedReload()).toMatchObject({
      code: "VITE:HMR_NO_BOUNDARY",
      file: "src/components/plain.ts",
      reason: 'export "Plain" changed kind',
    });
    expect(infoLine()).toBe("");
  });

  it("the stored reason is shown once and cleared", () => {
    sessionStorage.setItem("gwen:hmr-reload", JSON.stringify(reload));
    showStoredReload();
    showStoredReload();
    expect(warns.length).toBe(1);
    expect(warns[0]).toContain(
      "[GWEN HMR] full reload — the scene set changed (src/scenes/menu.ts)",
    );
    expect(sessionStorage.getItem("gwen:hmr-reload")).toBeNull();
  });

  it("a stored value that is not a reload is cleared and shows nothing", () => {
    sessionStorage.setItem("gwen:hmr-reload", "{not json");
    showStoredReload();
    expect(warns).toEqual([]);
    expect(sessionStorage.getItem("gwen:hmr-reload")).toBeNull();
  });

  it("a system export is swapped through hotReplaceSystem and the next frame runs the new body", async () => {
    let ran = 0;
    const Move = defineSystem("P784Move", () => {
      onUpdate(() => {
        ran = 1;
      });
    });
    const Move2 = defineSystem("P784Move", () => {
      onUpdate(() => {
        ran = 2;
      });
    });
    const engine = await openEngine();
    engine.createEntity();
    const entities = engine.getStats().entityCount;
    await engine.use(Move());
    await engine.startExternal();
    const hot = fakeHot();
    await applyHotUpdate(hot, { Move: ["system", Move] }, { Move: Move2 });
    await engine.advance(0.016);
    const line = infoLine();
    expect(line).toContain("[GWEN HMR] applied system P784Move (");
    expect(line).toContain("— reset: closure state");
    expect(engine.getStats().entityCount).toBe(entities);
    if (__GWEN_DEV__) {
      expect(line).toContain("(1)");
      expect(ran).toBe(2);
    } else {
      expect(line).toContain("(0)");
      expect(ran).toBe(1);
    }
    expect(hot.sent.some((entry) => entry[0] === "gwen:hmr-report")).toBe(true);
  });

  it.runIf(__GWEN_DEV__)("a failed swap prints not applied", async () => {
    const Move = defineSystem("P2095Move", () => {});
    const Broken = defineSystem("P2095Move", () => {
      throw new Error("setup boom");
    });
    const unit = (factory: (props: { id: number }) => object) =>
      defineActor("P2095Hero", definePrefab([]), factory);
    const Hero = unit(() => ({}));
    const Half = unit((props) => {
      if (props.id === 2) throw new Error("actor boom");
      return {};
    });
    const prev = loggedHot("P2095Hot", [], "old", {
      save() {
        throw new Error("save boom");
      },
      restore() {},
    });
    const next = definePlugin(() => ({
      name: "P2095Hot",
      setup() {
        throw new Error("setup boom");
      },
    }));
    const engine = await openEngine();
    await engine.use(Move());
    await engine.use(prev());
    await engine.use(Hero._plugin);
    Hero._plugin.spawn({ id: 1 });
    Hero._plugin.spawn({ id: 2 });
    const hot = fakeHot();

    await applyHotUpdate(hot, { Move: ["system", Move] }, { Move: Broken });
    await applyHotUpdate(hot, { Hero: ["actor", Hero] }, { Hero: Half });
    await applyPluginUpdate(hot, engine, [prev], [next]);

    expect({
      lines: vi.mocked(console.info).mock.calls.map(String),
      sent: hot.sent,
    }).toStrictEqual({
      lines: [
        "[GWEN HMR] not applied system P2095Move (0 applied, 1 failed) — the next good save runs it",
        "[GWEN HMR] not applied actor P2095Hero (1 applied, 1 failed) — the next good save runs it",
        "[GWEN HMR] not applied plugin P2095Hot (0 applied, 1 failed) — the next good save runs it — hot state not restored",
      ],
      sent: [
        { kind: "system", name: "P2095Move", count: 0 },
        { kind: "actor", name: "P2095Hero", count: 1 },
        { kind: "plugin", name: "P2095Hot", count: 0, detail: "hot state not restored" },
      ].map((report) => [
        "gwen:hmr-report",
        { applied: { status: "applied", ...report, failed: 1 } },
      ]),
    });
  });

  it("a renamed system reloads", async () => {
    const Old = defineSystem("counter", () => {});
    const Renamed = defineSystem("tally", () => {});
    const hot = fakeHot();

    await applyHotUpdate(hot, { Sys: ["system", Old] }, { Sys: Renamed }, "src/systems/move.ts");

    const renamed = {
      code: "VITE:HMR_NO_BOUNDARY",
      file: "src/systems/move.ts",
      reason: 'system "counter" was renamed "tally"',
    };
    expect({ sent: hot.sent, reloads, line: infoLine() }).toStrictEqual({
      sent: [["gwen:hmr-report", renamed]],
      reloads: 1,
      line: "",
    });
  });

  it("an export removed or renamed by the edit reloads with HMR_NO_BOUNDARY naming it", async () => {
    const Move = defineSystem("P784Gone", () => {
      onUpdate(() => {});
    });
    const Move2 = defineSystem("P784Gone", () => {
      onUpdate(() => {});
    });
    const engine = await openEngine();
    await engine.use(Move());
    const hot = fakeHot();
    await applyHotUpdate(hot, { Move: ["system", Move] }, {}, "src/systems/move.ts");
    expect(storedReload()).toMatchObject({
      code: "VITE:HMR_NO_BOUNDARY",
      file: "src/systems/move.ts",
      reason: 'export "Move" was removed or renamed',
    });
    sessionStorage.clear();
    await applyHotUpdate(hot, { Move: ["system", Move] }, { Moved: Move2 }, "src/systems/move.ts");
    expect(storedReload()).toMatchObject({
      code: "VITE:HMR_NO_BOUNDARY",
      file: "src/systems/move.ts",
      reason: 'export "Move" was removed or renamed',
    });
    expect(engine.getStats().plugins).toContain("P784Gone");
  });

  it("an actor renamed in a save reloads with HMR_NO_BOUNDARY naming both names", async () => {
    const Hero = defineActor("hero", definePrefab([]), () => ({}));
    const Knight = defineActor("knight", definePrefab([]), () => ({}));
    await applyHotUpdate(fakeHot(), { Hero: ["actor", Hero] }, { Hero: Knight }, "src/actors/a.ts");
    expect(storedReload()).toEqual({
      code: "VITE:HMR_NO_BOUNDARY",
      file: "src/actors/a.ts",
      reason: 'actor "hero" was renamed "knight"',
    });
    expect(reloads).toBe(1);
  });

  it("a counter name before and after reloads once and says what to write", async () => {
    const unnamed = () => defineActor(definePrefab([]), () => ({}));
    const [before, after] = [unnamed(), unnamed()];
    const counter = /^actor-\d+$/;
    expect(before.__actorName__).toMatch(counter);
    expect(after.__actorName__).toMatch(counter);
    expect(after.__actorName__).not.toBe(before.__actorName__);
    const file = "src/actors/a.ts";
    const stored = (reason: string) => ({ code: "VITE:HMR_NO_BOUNDARY", file, reason });
    const hot = fakeHot();

    await applyHotUpdate(hot, { Hero: ["actor", before] }, { Hero: after }, file);

    const named = stored(
      `actor "${before.__actorName__}" has no written name: write defineActor("Hero", …)`,
    );
    expect({ sent: hot.sent, reloads, line: infoLine() }).toStrictEqual({
      sent: [["gwen:hmr-report", named]],
      reloads: 1,
      line: "",
    });
    expect(storedReload()).toEqual(named);

    await applyHotUpdate(fakeHot(), { default: ["actor", before] }, { default: after }, file);
    expect(storedReload()).toEqual(
      stored(
        `actor "${before.__actorName__}" (export "default") has no written name: write defineActor("Name", …)`,
      ),
    );
    expect({ reloads, line: infoLine() }).toStrictEqual({ reloads: 2, line: "" });

    // One definition exported twice: its counter name does not change.
    sessionStorage.clear();
    await applyHotUpdate(fakeHot(), { Hero: ["actor", before] }, { Hero: before }, file);
    expect({ reloads, stored: storedReload() }).toStrictEqual({ reloads: 2, stored: null });

    // One written name is a rename: from a counter name to it, and back.
    const Knight = defineActor("knight", definePrefab([]), () => ({}));
    await applyHotUpdate(fakeHot(), { Hero: ["actor", before] }, { Hero: Knight }, file);
    expect(storedReload()).toEqual(stored(`actor "${before.__actorName__}" was renamed "knight"`));
    await applyHotUpdate(fakeHot(), { Hero: ["actor", Knight] }, { Hero: after }, file);
    expect(storedReload()).toEqual(stored(`actor "knight" was renamed "${after.__actorName__}"`));
    expect(reloads).toBe(4);
  });

  it("the applied line appends the detail of the report", async () => {
    const log: string[] = [];
    let restoreCalled = false;
    const prev = loggedHot("P784Hot", log, "old", {
      save() {
        return 1;
      },
      restore() {},
    });
    const next = loggedHot("P784Hot", log, "new", {
      save() {
        return 2;
      },
      restore() {
        restoreCalled = true;
        throw new Error("restore failed");
      },
    });
    const engine = await openEngine();
    await engine.use(prev());
    log.length = 0;
    const hot = fakeHot();
    await applyPluginUpdate(hot, engine, [prev], [next]);
    expect(log).toEqual(["old teardown", "new setup"]);
    const line = infoLine();
    expect(line).toContain("[GWEN HMR] applied plugin P784Hot");
    expect(line).toContain("— reset: closure state");
    if (__GWEN_DEV__) {
      expect(restoreCalled).toBe(true);
      expect(line).toContain("hot state not restored");
    } else {
      expect(restoreCalled).toBe(false);
      expect(line).not.toContain("hot state not restored");
    }
  });

  it("a plugin swap replaces the installed plugin through hotReplacePlugin and prints one applied line", async () => {
    const log: string[] = [];
    const prev = logged("P784Swap", log, "old");
    const next = logged("P784Swap", log, "new");
    const engine = await openEngine();
    await engine.use(prev());
    log.length = 0;
    const hot = fakeHot();
    await applyPluginUpdate(hot, engine, [prev], [next]);
    expect(log).toEqual(["old teardown", "new setup"]);
    expect(infoLine()).toContain("[GWEN HMR] applied plugin P784Swap (1) — reset: closure state");
    log.length = 0;
    await applyPluginUpdate(hot, engine, [next], [next]);
    expect(log).toEqual([]);
  });

  it.runIf(__GWEN_DEV__)(
    "a plugin that another plugin requires is swapped with it and prints one applied line",
    async () => {
      const log: string[] = [];
      const prev = logged("P784Local", log, "old");
      const next = logged("P784Local", log, "new");
      const layered = definePlugin(() => ({
        name: "P784Layered",
        requires: { plugins: ["P784Local"] },
        setup() {
          log.push("layered setup");
        },
      }));
      const engine = await openEngine();
      await engine.use(prev());
      await engine.use(layered());
      log.length = 0;
      const hot = fakeHot();
      await applyPluginUpdate(hot, engine, [prev], [next]);
      expect(log).toEqual(["old teardown", "new setup", "layered setup"]);
      expect(infoLine()).toContain("[GWEN HMR] applied plugin P784Local (1)");
      expect(sessionStorage.getItem("gwen:hmr-reload")).toBeNull();
    },
  );

  it.runIf(__GWEN_DEV__)(
    "a base swap that breaks an extension reloads with HMR_EXTENSION_API_MISMATCH and installs nothing more",
    async () => {
      const log: string[] = [];
      const base = (tag: string, major: number) =>
        definePlugin({ provides: [], extensionApi: { major, minor: 0 } }, () => ({
          name: "P784Base",
          setup() {
            log.push(`${tag} setup`);
          },
        }));
      const prev = base("base 1", 1);
      const next = base("base 2", 2);
      const ext = definePlugin(() => ({
        name: "P784Ext",
        requires: { plugins: [{ name: "P784Base", extensionApi: { major: 1, minor: 0 } }] },
        setup() {},
      }));
      const engine = await openEngine();
      await engine.use(prev());
      await engine.use(ext());
      log.length = 0;
      const hot = fakeHot();
      await applyPluginUpdate(hot, engine, [prev], [next]);
      expect(storedReload()).toMatchObject({ code: "VITE:HMR_EXTENSION_API_MISMATCH" });
      expect(log).toEqual(["base 2 setup"]);
      expect(reloads).toBe(1);
      expect([...engine.getStats().plugins]).toEqual(["P784Base"]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "an extension whose setup throws on the second install reloads with HMR_PLUGIN_SWAP_FAILED",
    async () => {
      const log: string[] = [];
      const prev = logged("P784Local", log, "old");
      const next = logged("P784Local", log, "new");
      let installs = 0;
      const ext = definePlugin(() => ({
        name: "P784Ext",
        requires: { plugins: ["P784Local"] },
        setup() {
          installs += 1;
          if (installs > 1) throw new Error("P784Ext setup failed");
        },
      }));
      const engine = await openEngine();
      await engine.use(prev());
      await engine.use(ext());
      const hot = fakeHot();
      await applyPluginUpdate(hot, engine, [prev], [next]);
      expect(storedReload()).toMatchObject({
        code: "VITE:HMR_PLUGIN_SWAP_FAILED",
        reason: expect.stringContaining("P784Ext"),
      });
    },
  );

  it("applyPluginUpdate without an engine reloads with HMR_ENGINE_NOT_RUNNING", async () => {
    const log: string[] = [];
    const prev = logged("P784Late", log, "prev");
    const next = logged("P784Late", log, "next");
    const hot = fakeHot();
    await applyPluginUpdate(hot, undefined, [prev], [next]);
    expect(storedReload()).toMatchObject({ code: "VITE:HMR_ENGINE_NOT_RUNNING" });
    expect(reloads).toBe(1);
  });

  it("next undefined in applyPluginUpdate swaps nothing", async () => {
    const log: string[] = [];
    const prev = logged("P784Bare", log, "prev");
    const next = logged("P784Bare", log, "next");
    const engine = await openEngine();
    await engine.use(prev());
    log.length = 0;
    const hot = fakeHot();
    await applyPluginUpdate(hot, engine, [prev], undefined);
    expect(log).toEqual([]);
    expect([...engine.getStats().plugins]).toEqual(["P784Bare"]);
    await applyPluginUpdate(hot, engine, [prev], [next]);
    expect(log).toEqual(["prev teardown", "next setup"]);
  });

  it("an actor export and a layout export are swapped through hotReplaceActor and hotReplaceLayout", async () => {
    const Hero = defineActor("P784Hero", definePrefab([]), () => ({}));
    const Hero2 = defineActor("P784Hero", definePrefab([]), () => ({ hit: 1 }));
    const Stage = defineLayout(() => ({}));
    const Stage2 = defineLayout(() => ({}));
    const engine = await openEngine();
    const alive = engine.getStats().entityCount;
    const hot = fakeHot();
    await applyHotUpdate(
      hot,
      { Hero: ["actor", Hero], Stage: ["layout", Stage] },
      { Hero: Hero2, Stage: Stage2 },
    );
    const line = infoLine();
    expect(line).toContain(
      "[GWEN HMR] applied actor P784Hero (0) — reset: closure state, children",
    );
    expect(line).toContain("[GWEN HMR] applied layout anonymous (0) — reset: layout entity ids");
    expect(engine.getStats().entityCount).toBe(alive);
  });

  it("a scene swap line says its entities and onEnter are reset", async () => {
    const Game = defineScene("p784", () => {});
    const Game2 = defineScene("p784", () => {});
    const engine = await openEngine();
    const alive = engine.getStats().entityCount;
    const hot = fakeHot();
    await applyHotUpdate(hot, { Game: ["scene", Game] }, { Game: Game2 });
    expect(infoLine()).toContain(
      "[GWEN HMR] applied scene p784 (0) — reset: scene entities, onEnter",
    );
    expect(engine.getStats().entityCount).toBe(alive);
  });

  it("a scene swap applies a scene that is a plain object", async () => {
    const Game = defineScene("p784plain", () => {});
    const Game2 = defineScene("p784plain", () => {});
    const engine = await openEngine();
    const alive = engine.getStats().entityCount;
    const hot = fakeHot();
    await applyHotUpdate(hot, { Game: ["scene", Game] }, { Game: Game2 });
    expect({ kind: typeof Game, line: infoLine(), alive: engine.getStats().entityCount }).toEqual({
      kind: "object",
      line: expect.stringContaining(
        "[GWEN HMR] applied scene p784plain (0) — reset: scene entities, onEnter",
      ),
      alive,
    });
  });

  it("a gwen:hmr-reload payload is stored and a bad one is not, a kind change names the file, and a shorter plugin list keeps the rest", async () => {
    const hot = fakeHot();
    persistReload(hot, reload);
    expect(storedReload()).toEqual(reload);
    expect(warns).toEqual([]);
    showStoredReload();
    expect(warns[0]).toContain(
      "[GWEN HMR] full reload — the scene set changed (src/scenes/menu.ts)",
    );
    expect(hot.sent).toEqual([["gwen:hmr-report", reload]]);
    expect(reloads).toBe(1);
    sessionStorage.clear();
    reloads = 0;
    persistReload(hot, { code: "VITE:HMR_NOPE", file: "a.ts", reason: "x" });
    persistReload(hot, { code: "VITE:HMR_SCENE_SET_CHANGED", reason: "missing file" });
    expect(reloads).toBe(0);
    expect(sessionStorage.length).toBe(0);
    const Move = defineSystem("P784Kind", () => {});
    const Hero = defineActor("P784Kind", definePrefab([]), () => ({}));
    await applyHotUpdate(hot, { Move: ["system", Move] }, { Move: Hero }, "src/systems/move.ts");
    expect(storedReload()).toMatchObject({
      file: "src/systems/move.ts",
      reason: 'export "Move" changed kind',
    });
    sessionStorage.clear();
    await applyHotUpdate(hot, { Move: ["nope", Move] }, { Move }, "src/systems/move.ts");
    expect(storedReload()).toMatchObject({
      file: "src/systems/move.ts",
      reason: 'export "Move" changed kind',
    });
    const log: string[] = [];
    const a = logged("P784LenA", log, "a");
    const b = logged("P784LenB", log, "b");
    const a2 = logged("P784LenA", log, "a2");
    const c = logged("P784LenC", log, "c");
    const engine = await openEngine();
    await engine.use(a());
    await engine.use(b());
    log.length = 0;
    await applyPluginUpdate(hot, engine, [a, b], [a2]);
    expect(log).toEqual(["a teardown", "a2 setup"]);
    expect([...engine.getStats().plugins]).toContain("P784LenB");
    expect([...engine.getStats().plugins]).not.toContain("P784LenC");
    log.length = 0;
    await applyPluginUpdate(hot, engine, [a2], [a2, c]);
    expect(log).toEqual([]);
    expect([...engine.getStats().plugins]).toContain("P784LenB");
    expect([...engine.getStats().plugins]).not.toContain("P784LenC");
  });
});
