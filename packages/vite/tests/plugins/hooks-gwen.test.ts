/**
 * `gwen()` carries the `gwen:hooks` sub-plugin, so a project built or served with only `gwen()`
 * gets `.gwen/types/hooks.d.ts` from `src/hooks.ts`. The plugin reads the same auto-import list
 * that `loadResolved` fills in place, so a bare `defineHooks` (no import) is found.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plugin } from "vite";
import { describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import { build, createServer, withoutPrebundle } from "../isolated-server.js";

const BARE_HOOKS = [
  "export const gameHooks = defineHooks({",
  '  "game:start": () => {},',
  "});",
  "",
].join("\n");

const TWO_HOOKS = [
  BARE_HOOKS,
  "export const uiHooks = defineHooks({",
  '  "ui:open": () => {},',
  "});",
  "",
].join("\n");

/** A temp project with an empty module list, a trivial entry and, when given, `src/hooks.ts`. */
function openProject(hooksSource: string | undefined): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-hooks-gwen-")));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "package.json"), '{ "name": "hooks-gwen", "type": "module" }\n');
  writeFileSync(join(root, "gwen.config.ts"), "export default { modules: [] };\n");
  writeFileSync(join(root, "src", "main.ts"), "export const main = 1;\n");
  if (hooksSource !== undefined) writeFileSync(join(root, "src", "hooks.ts"), hooksSource);
  return root;
}

async function buildProject(root: string, plugins: Plugin[]): Promise<void> {
  await build({
    configFile: false,
    root,
    mode: "production",
    logLevel: "silent",
    plugins,
    build: {
      write: false,
      minify: false,
      rollupOptions: { input: join(root, "src", "main.ts") },
    },
  });
}

function hooksPlugin(plugins: readonly Plugin[]): Plugin | undefined {
  return plugins.find((plugin) => plugin.name === "gwen:hooks");
}

function hooksDtsPath(root: string): string {
  return join(root, ".gwen", "types", "hooks.d.ts");
}

describe("gwen() carries the gwen:hooks plugin", () => {
  it("gwen() build writes hooks.d.ts for a bare auto-imported defineHooks", async () => {
    const root = openProject(BARE_HOOKS);
    try {
      await buildProject(root, gwen());
      const dts = readFileSync(hooksDtsPath(root), "utf-8");
      expect(dts).toContain("interface GwenRuntimeHooks extends InferHooks<typeof gameHooks>");
      expect(dts).toContain("import type { gameHooks } from '../../src/hooks';");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("gwen() rewrites hooks.d.ts when src/hooks.ts changes", async () => {
    const root = openProject(BARE_HOOKS);
    // Vite calls `handleHotUpdate` of every plugin in order: the observer listed after gwen() resolves
    // once the `gwen:hooks` hook of `gwen()` has run for the change.
    let hotUpdateSeen: () => void = () => undefined;
    const hotUpdate = new Promise<void>((resolve) => {
      hotUpdateSeen = resolve;
    });
    const observer: Plugin = {
      name: "test:hot-update-observer",
      handleHotUpdate() {
        hotUpdateSeen();
      },
    };
    // The server starts before `TWO_HOOKS` is written: its `buildStart` writes the one-hook file.
    const server = await createServer({
      configFile: false,
      root,
      logLevel: "silent",
      appType: "custom",
      plugins: [...gwen(), observer, withoutPrebundle()],
      server: { port: 0, watch: null },
    });
    try {
      await server.listen();
      expect(readFileSync(hooksDtsPath(root), "utf-8")).not.toContain("uiHooks");

      const file = join(root, "src", "hooks.ts");
      writeFileSync(file, TWO_HOOKS);
      server.watcher.emit("change", file);
      await hotUpdate;

      const dts = readFileSync(hooksDtsPath(root), "utf-8");
      expect(dts).toContain("import type { gameHooks, uiHooks } from '../../src/hooks';");
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("gwen() builds with the hooks plugin and writes no hooks.d.ts without src/hooks.ts", async () => {
    const root = openProject(undefined);
    try {
      const plugins = gwen();
      expect(hooksPlugin(plugins)?.name).toBe("gwen:hooks");
      await buildProject(root, plugins);
      expect(existsSync(hooksDtsPath(root))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
