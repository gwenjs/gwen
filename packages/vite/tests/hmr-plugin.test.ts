/** `gwen:hmr`: one sub-plugin, the virtual module on serve only, and the report listener. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Plugin, PluginOption } from "vite";
import { resolveConfig } from "./isolated-server.js";
import { gwen } from "../src/index.js";
import { gwenVitePlugin } from "../src/plugins/index.js";
import { flatPlugins } from "./hmr-helpers.js";

async function resolveVirtual(plugin: Plugin, command: "serve" | "build"): Promise<unknown> {
  const config = await resolveConfig({ configFile: false, logLevel: "silent" }, command);
  const ready = plugin.configResolved;
  if (typeof ready === "function") await ready.call({} as never, config);
  const resolve = plugin.resolveId;
  if (typeof resolve !== "function") return undefined;
  return resolve.call({} as never, "virtual:gwen/hmr", undefined, { isEntry: false } as never);
}

describe("gwen:hmr", () => {
  it.each([
    ["gwen()", () => gwen()],
    ["gwenVitePlugin()", () => gwenVitePlugin()],
  ] satisfies Array<[string, () => PluginOption]>)(
    "%s lists gwen:hmr once; virtual:gwen/hmr resolves on serve and not on build",
    async (_name, make) => {
      const named = flatPlugins(make()).filter((plugin) => plugin.name === "gwen:hmr");
      expect(named).toHaveLength(1);
      const plugin = named[0];
      if (plugin === undefined) {
        expect(plugin).toBeDefined();
        return;
      }
      const served = await resolveVirtual(plugin, "serve");
      expect(typeof served).toBe("string");
      if (typeof served !== "string") return;
      expect(readFileSync(served, "utf8")).toContain("function applyHotUpdate");
      const built = await resolveVirtual(plugin, "build");
      expect(typeof built).not.toBe("string");
    },
  );

  it("a gwen:hmr-report event from the page logs one line through the Vite logger", async () => {
    const lines: string[] = [];
    const listeners = new Map<string, (payload: unknown) => void>();
    const server = {
      ws: {
        on(event: string, cb: (payload: unknown) => void) {
          listeners.set(event, cb);
        },
      },
      config: {
        logger: {
          info(message: string) {
            lines.push(`info:${message}`);
          },
          warn(message: string) {
            lines.push(`warn:${message}`);
          },
        },
      },
    };
    const plugin = flatPlugins(gwen()).find((item) => item.name === "gwen:hmr");
    expect(plugin?.name).toBe("gwen:hmr");
    const hook = plugin?.configureServer;
    if (typeof hook === "function") await hook.call({} as never, server as never);
    const onReport = listeners.get("gwen:hmr-report");
    onReport?.({ applied: { kind: "system", name: "Move", count: 1 } });
    onReport?.({
      code: "VITE:HMR_SCENE_SET_CHANGED",
      file: "src/scenes/menu.ts",
      reason: "the scene set changed",
    });
    const text = lines.join("\n");
    expect(text).toContain("info:");
    expect(text).toContain("applied");
    expect(text).toContain("Move");
    expect(text).toContain("warn:");
    expect(text).toContain("VITE:HMR_SCENE_SET_CHANGED");
  });

  it("a gwen:hmr-report logs the exact applied and full reload lines", async () => {
    const lines: string[] = [];
    const listeners = new Map<string, (payload: unknown) => void>();
    const server = {
      ws: {
        on(event: string, cb: (payload: unknown) => void) {
          listeners.set(event, cb);
        },
      },
      config: {
        logger: {
          info(message: string) {
            lines.push(`info:${message}`);
          },
          warn(message: string) {
            lines.push(`warn:${message}`);
          },
        },
      },
    };
    const plugin = flatPlugins(gwen()).find((item) => item.name === "gwen:hmr");
    const hook = plugin?.configureServer;
    if (typeof hook === "function") await hook.call({} as never, server as never);
    const onReport = listeners.get("gwen:hmr-report");
    onReport?.({ applied: { kind: "system", name: "Move", count: 3 } });
    onReport?.({
      code: "VITE:HMR_SCENE_SET_CHANGED",
      file: "src/scenes/menu.ts",
      reason: "the scene set changed",
    });
    expect(lines).toEqual([
      "info:[GWEN HMR] applied system Move (3) — reset: closure state",
      "warn:[GWEN HMR] full reload — the scene set changed (src/scenes/menu.ts) (VITE:HMR_SCENE_SET_CHANGED)",
    ]);
  });

  it("a gwen:hmr-report applied line carries the reset list like the browser line", async () => {
    const lines: string[] = [];
    const listeners = new Map<string, (payload: unknown) => void>();
    const server = {
      ws: {
        on(event: string, cb: (payload: unknown) => void) {
          listeners.set(event, cb);
        },
      },
      config: {
        logger: {
          info(message: string) {
            lines.push(`info:${message}`);
          },
          warn(message: string) {
            lines.push(`warn:${message}`);
          },
        },
      },
    };
    const plugin = flatPlugins(gwen()).find((item) => item.name === "gwen:hmr");
    const hook = plugin?.configureServer;
    if (typeof hook === "function") await hook.call({} as never, server as never);
    const onReport = listeners.get("gwen:hmr-report");
    onReport?.({ applied: { kind: "scene", name: "menu", count: 1 } });
    onReport?.({ applied: { kind: "actor", name: "Hero", count: 2, detail: "2 respawned" } });
    onReport?.({ applied: { kind: "component", name: "Score", count: 0 } });
    expect(lines).toEqual([
      "info:[GWEN HMR] applied scene menu (1) — reset: scene entities, onEnter",
      "info:[GWEN HMR] applied actor Hero (2) — 2 respawned — reset: closure state, children",
      "info:[GWEN HMR] applied component Score (0) — reset: nothing",
    ]);
  });

  it("the terminal prints not applied", async () => {
    const lines: string[] = [];
    const listeners = new Map<string, (payload: unknown) => void>();
    const server = {
      ws: {
        on(event: string, cb: (payload: unknown) => void) {
          listeners.set(event, cb);
        },
      },
      config: {
        logger: {
          info(message: string) {
            lines.push(`info:${message}`);
          },
          warn(message: string) {
            lines.push(`warn:${message}`);
          },
        },
      },
    };
    const plugin = flatPlugins(gwen()).find((item) => item.name === "gwen:hmr");
    const hook = plugin?.configureServer;
    if (typeof hook === "function") await hook.call({} as never, server as never);
    const onReport = listeners.get("gwen:hmr-report");
    onReport?.({ applied: { kind: "actor", name: "Hero", count: 1, failed: 2 } });
    onReport?.({
      applied: { kind: "plugin", name: "Local", count: 0, failed: 1, detail: "state lost" },
    });
    expect(lines).toEqual([
      "info:[GWEN HMR] not applied actor Hero (1 applied, 2 failed) — the next good save runs it",
      "info:[GWEN HMR] not applied plugin Local (0 applied, 1 failed) — the next good save runs it — state lost",
    ]);
  });

  it("the terminal prints a file not applied", async () => {
    const lines: string[] = [];
    const listeners = new Map<string, (payload: unknown) => void>();
    const server = {
      ws: {
        on(event: string, cb: (payload: unknown) => void) {
          listeners.set(event, cb);
        },
      },
      config: {
        logger: {
          info(message: string) {
            lines.push(`info:${message}`);
          },
          warn(message: string) {
            lines.push(`warn:${message}`);
          },
        },
      },
    };
    const plugin = flatPlugins(gwen()).find((item) => item.name === "gwen:hmr");
    const hook = plugin?.configureServer;
    if (typeof hook === "function") await hook.call({} as never, server as never);
    const onReport = listeners.get("gwen:hmr-report");
    onReport?.({
      notApplied: {
        file: "src/scenes/level.ts",
        reason: "does not provide an export named 'Hero'",
      },
    });
    expect(lines).toEqual([
      "info:[GWEN HMR] not applied src/scenes/level.ts — does not provide an export named 'Hero'",
    ]);
  });
});
