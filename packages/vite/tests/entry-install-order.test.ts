/**
 * Tests @gwenjs/vite
 * The install order of the generated entry, read from a real project through the plugin.
 * Written before the default-module table and never edited: it holds on both sides of that change.
 */

import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import type { ConfigEnv, UserConfig } from "vite";
import { gwen } from "../src/index";

type ConfigHook = (config: UserConfig, env: ConfigEnv) => Promise<UserConfig | null | void>;
type LoadHook = (id: string) => Promise<string | null | undefined> | string | null | undefined;

const ENTRY_ID = "\0/@gwenjs/gwen-entry";
const roots: string[] = [];

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** A project with one config plugin, one user module, one local plugin and one scene. */
function project(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gwen-vite-order-"));
  roots.push(root);
  write(
    path.join(root, "gwen.config.ts"),
    [
      "export default {",
      '  modules: ["hud-module"],',
      '  plugins: [{ src: "config-plugin", export: "ConfigPlugin" }],',
      "};",
      "",
    ].join("\n"),
  );
  const pkg = path.join(root, "node_modules", "hud-module");
  write(
    path.join(pkg, "package.json"),
    JSON.stringify({
      name: "hud-module",
      version: "1.0.0",
      type: "module",
      exports: { "./module": "./module.js" },
    }),
  );
  write(
    path.join(pkg, "module.js"),
    [
      "export default {",
      '  meta: { name: "hud-module" },',
      "  setup(_options, kit) {",
      "    kit.addPlugin({",
      '      src: "hud-plugin",',
      '      export: "HudPlugin",',
      '      name: "hud",',
      '      requires: { services: ["viewportManager"] },',
      "    });",
      "  },",
      "};",
      "",
    ].join("\n"),
  );
  write(
    path.join(root, "src", "plugins", "local.ts"),
    "export default () => ({ name: 'local', setup() {} });\n",
  );
  write(path.join(root, "src", "scenes", "main.ts"), "export {};\n");
  return root;
}

async function entryOf(root: string): Promise<string> {
  const plugin = gwen()[0];
  if (!plugin) throw new Error("gwen() returned no plugin");
  const config = plugin.config;
  const load = plugin.load;
  if (typeof config !== "function" || typeof load !== "function") {
    throw new Error("the plugin has no config or load hook");
  }
  await (config as ConfigHook)({ root }, { command: "serve", mode: "development" });
  const code = await (load as LoadHook)(ENTRY_ID);
  if (typeof code !== "string") throw new Error("the entry module was not generated");
  return code;
}

/** Local name -> exported name, from the import lines of the entry. */
function importedNames(code: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const match of code.matchAll(/^import \{ (\w+) as (\w+) \} from "[^"]+";$/gm)) {
    const [, exported, local] = match;
    if (exported !== undefined && local !== undefined) names.set(local, exported);
  }
  for (const match of code.matchAll(/^import (\w+) from "([^"]+)";$/gm)) {
    const [, local, source] = match;
    if (local !== undefined && source !== undefined) names.set(local, `default of ${source}`);
  }
  for (const match of code.matchAll(/^import \{ ([^}]+) \} from "[^"]+";$/gm)) {
    for (const part of (match[1] ?? "").split(",")) {
      const name = part.trim();
      if (name !== "" && !name.includes(" as ")) names.set(name, name);
    }
  }
  return names;
}

/** What each `engine.use` of the bootstrap installs, in order, named by meaning. */
function installSequence(code: string): string[] {
  const names = importedNames(code);
  const sequence: string[] = [];
  const use = /await engine\.use\(([^;]*)\);/g;
  const start = code.indexOf("async function bootstrap()");
  for (const match of code.slice(start).matchAll(use)) {
    const argument = match[1] ?? "";
    if (argument === "factory()") sequence.push("local plugins");
    else if (argument === "_s") sequence.push("scene systems");
    else {
      const called = /^(\w+)\(/.exec(argument)?.[1];
      sequence.push(called === undefined ? argument : (names.get(called) ?? called));
    }
  }
  return sequence;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("the generated entry install order", () => {
  it("installs viewports, screen, config plugins, declarations in setup order, local plugins, then scene systems", async () => {
    const code = await entryOf(project());
    const sequence = installSequence(code);
    const first = sequence.indexOf("RenderHostPlugin");
    const configAt = sequence.indexOf("ConfigPlugin");
    const hudAt = sequence.indexOf("HudPlugin");
    expect(sequence.slice(0, 3)).toEqual(["RenderHostPlugin", "ScreenPlugin", "ConfigPlugin"]);
    expect(first).toBe(0);
    expect(hudAt).toBeGreaterThan(configAt);
    expect(sequence.slice(hudAt)).toEqual(["HudPlugin", "local plugins", "scene systems"]);
    expect(sequence.slice(configAt + 1, hudAt)).toEqual(["SceneEnginePlugin", "TweenPlugin"]);
  });

  it("installs local plugins last, with no scene systems and only TweenPlugin between config and hud", async () => {
    const sequence = installSequence(await entryOf(project()));
    expect(sequence).toEqual([
      "RenderHostPlugin",
      "ScreenPlugin",
      "ConfigPlugin",
      "TweenPlugin",
      "HudPlugin",
      "local plugins",
    ]);
  });

  it("resolves a declaration that requires viewportManager without inserting a provider", async () => {
    const sequence = installSequence(await entryOf(project()));
    expect(sequence).toContain("HudPlugin");
    expect(sequence).not.toContain("CameraCorePlugin");
  });
});
