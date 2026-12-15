import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Plugin, ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwenTweenPlugin } from "../src/plugins/tween.js";
import type { GwenViteOptions } from "../src/types.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";

// ── gwenTweenPlugin — virtual module ─────────────────────────────────────────

const VIRTUAL_ID = "virtual:gwen/used-easings";
const TWEEN_AUTO = [{ name: "useTween", from: "@gwenjs/core/tween" }];

/** The text of a `load` result: the string itself, or the `code` of an object result. */
function textOf(result: unknown): string {
  if (typeof result === "string") return result;
  if (typeof result !== "object" || result === null) return "";
  return "code" in result && typeof result.code === "string" ? result.code : "";
}

describe("gwenTweenPlugin()", () => {
  const roots: string[] = [];
  const servers: ViteDevServer[] = [];

  afterEach(async () => {
    for (const server of servers) await server.close();
    servers.length = 0;
    for (const dir of roots) rmSync(dir, { recursive: true, force: true });
    roots.length = 0;
  });

  /** A real dev server on `projectRoot` that runs `plugin`, closed after the test. */
  async function openServer(projectRoot: string, plugin: Plugin): Promise<ViteDevServer> {
    const server = await createServer({
      configFile: false,
      root: projectRoot,
      logLevel: "silent",
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
      plugins: [plugin, withoutPrebundle()],
      server: { middlewareMode: true, hmr: false, watch: null, fs: { strict: false } },
    });
    servers.push(server);
    return server;
  }

  /** A project root on disk holding `files` (path relative to the root to source text). */
  function projectWith(files: Record<string, string>): string {
    const projectRoot = mkdtempSync(join(tmpdir(), "gwen-tween-plugin-"));
    roots.push(projectRoot);
    for (const [rel, source] of Object.entries(files)) {
      const full = join(projectRoot, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, source);
    }
    return projectRoot;
  }

  /** Create the plugin for `projectRoot` and load the virtual module. */
  async function loadVirtual(projectRoot: string, opts: GwenViteOptions = {}): Promise<string> {
    const server = await openServer(
      projectRoot,
      gwenTweenPlugin({ autoImports: TWEEN_AUTO, ...opts }),
    );
    const resolved = await server.pluginContainer.resolveId(VIRTUAL_ID);
    if (resolved === null) return "";
    return textOf(await server.pluginContainer.load(resolved.id));
  }

  it("has the correct plugin name", () => {
    const plugin = gwenTweenPlugin();
    expect(plugin.name).toBe("gwen:tween");
  });

  it("resolves virtual:gwen/used-easings to internal ID", async () => {
    const server = await openServer(projectWith({}), gwenTweenPlugin());
    const resolved = await server.pluginContainer.resolveId(VIRTUAL_ID);
    expect(resolved?.id).toBe("\0virtual:gwen/used-easings");
  });

  it("does not resolve unknown module IDs", async () => {
    const server = await openServer(projectWith({}), gwenTweenPlugin());
    expect(await server.pluginContainer.resolveId("some-other-module")).toBeNull();
  });

  it("virtual module exports empty array when no useTween files are processed", async () => {
    const output = await loadVirtual(projectWith({}));
    expect(output).toContain("export const usedEasings = []");
  });

  it("virtual module exports detected easing names", async () => {
    const output = await loadVirtual(
      projectWith({ "src/a.ts": "const t = useTween({ duration: 1, easing: 'easeOutQuad' });\n" }),
    );
    expect(output).toContain("easeOutQuad");
    expect(output).toContain("export const usedEasings");
  });

  it("virtual module exports multiple unique easing names sorted", async () => {
    const output = await loadVirtual(
      projectWith({
        "src/a.ts": "useTween({ duration: 1, easing: 'spring' })\n",
        "src/b.ts": "useTween({ duration: 2, easing: 'linear' })\n",
      }),
    );
    // Both names must appear.
    expect(output).toContain("linear");
    expect(output).toContain("spring");
    // Sorted: linear before spring alphabetically.
    expect(output.indexOf("linear")).toBeLessThan(output.indexOf("spring"));
  });

  it("does nothing when disableEasingAnalysis is true", async () => {
    const projectRoot = projectWith({
      "src/a.ts": "useTween({ duration: 1, easing: 'easeOutQuad' })\n",
    });
    const output = await loadVirtual(projectRoot, { tween: { disableEasingAnalysis: true } });
    // Should still return an empty array — no analysis was performed.
    expect(output).toContain("export const usedEasings = []");
  });

  it("load reads the project sources again on every call", async () => {
    const projectRoot = projectWith({
      "src/a.ts": "useTween({ duration: 1, easing: 'easeOutExpo' })\n",
    });
    const server = await openServer(projectRoot, gwenTweenPlugin({ autoImports: TWEEN_AUTO }));
    const resolved = await server.pluginContainer.resolveId(VIRTUAL_ID);
    expect(resolved?.id).toBe("\0virtual:gwen/used-easings");
    if (resolved === null) return;

    expect(textOf(await server.pluginContainer.load(resolved.id))).toContain("easeOutExpo");

    writeFileSync(
      join(projectRoot, "src", "a.ts"),
      "useTween({ duration: 1, easing: 'easeInBack' })\n",
    );
    const second = textOf(await server.pluginContainer.load(resolved.id));
    expect(second).toContain("easeInBack");
    expect(second).not.toContain("easeOutExpo");
  });

  it("virtual module exports the easing names found under the project root", async () => {
    const projectRoot = projectWith({
      "src/actor.ts": 'useTween({ duration: 1, easing: "easeInBack" });\n',
    });
    const text = await loadVirtual(projectRoot);
    expect(text).toContain("easeInBack");
  });
});
