/**
 * @file Default loader and `@gwenjs/app/resolve` entry for `<pkg>/module`.
 *
 * Real packages live under a temp `node_modules`. The directory is removed
 * in `finally`. No loader is passed, so `GwenApp.setupModules` uses its default.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";
import { GwenApp } from "../src/app";
import { resolveLoadedConfig } from "../src/config";
import { resolveModuleEntry } from "../src/module-entry";
import * as resolveEntry from "../src/resolve";

declare global {
  // The list the generated test modules push their label to.
  var __gwenAppModuleEntrySeen: string[] | undefined;
}

const SEEN_KEY = "__gwenAppModuleEntrySeen";

function moduleSource(label: string): string {
  return [
    "export default {",
    `  meta: { name: ${JSON.stringify(label)} },`,
    `  setup() { globalThis[${JSON.stringify(SEEN_KEY)}].push(${JSON.stringify(label)}); },`,
    "};",
    "",
  ].join("\n");
}

function installPackage(
  root: string,
  name: string,
  manifest: Record<string, unknown>,
  files: Record<string, string>,
): void {
  const dir = join(root, "node_modules", ...name.split("/"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name, version: "1.0.0", type: "module", ...manifest }),
  );
  for (const [file, source] of Object.entries(files)) {
    writeFileSync(join(dir, file), source);
  }
}

afterEach(() => {
  globalThis.__gwenAppModuleEntrySeen = undefined;
});

describe("@gwenjs/app/resolve entry", () => {
  it("exports resolveModuleEntry as a function", () => {
    expect(typeof resolveEntry.resolveModuleEntry).toBe("function");
  });
});

describe("GwenApp default module loader", () => {
  it('loads a package from its ./module entry, not from "."', async () => {
    const root = mkdtempSync(join(tmpdir(), "gwen-app-entry-"));
    const seen: string[] = [];
    globalThis.__gwenAppModuleEntrySeen = seen;
    try {
      installPackage(
        root,
        "mod-split",
        { exports: { ".": "./index.js", "./module": "./mod.js" } },
        {
          "index.js": `throw new Error("dot-entry");\n`,
          "mod.js": moduleSource("from-module"),
        },
      );
      const config = resolveLoadedConfig({ modules: ["mod-split"], localModulesDir: false });
      await expect(
        new GwenApp().setupModules(config, undefined, { root }),
      ).resolves.toBeUndefined();
      expect(seen).toEqual(["from-module"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects with the module-entry code and the package name when the package has no ./module export", async () => {
    const root = mkdtempSync(join(tmpdir(), "gwen-app-entry-"));
    const name = "mod-dot-only";
    try {
      installPackage(
        root,
        name,
        { exports: { ".": "./index.js" } },
        { "index.js": moduleSource("dot-only") },
      );
      const config = resolveLoadedConfig({ modules: [name], localModulesDir: false });
      const pending = new GwenApp().setupModules(config, undefined, { root });
      await expect(pending).rejects.toMatchObject({ code: "APP:MODULE_ENTRY_MISSING" });
      await expect(pending).rejects.toThrow(name);
      await expect(pending).rejects.toThrow("./module");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("a malformed package.json loads with the load code and no install hint", async () => {
    const root = mkdtempSync(join(tmpdir(), "gwen-app-entry-"));
    const name = "mod-bad-json";
    try {
      const dir = join(root, "node_modules", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "package.json"), "{");
      const config = resolveLoadedConfig({ modules: [name], localModulesDir: false });
      const caught: unknown = await new GwenApp()
        .setupModules(config, undefined, { root })
        .catch((error: unknown) => error);
      expect(caught).toBeInstanceOf(GwenError);
      if (!(caught instanceof GwenError)) return;
      expect(caught.code).toBe("APP:MODULE_LOAD_FAILED");
      expect(caught.message).toContain("JSON");
      expect(caught.hint).toBeUndefined();
      expect(caught.message.includes("gwen add")).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/** Real package dir under `store`, linked into `<root>/node_modules/<name>`. */
function linkPackage(
  store: string,
  root: string,
  name: string,
  files: Record<string, string>,
): string {
  const real = join(store, name);
  mkdirSync(real, { recursive: true });
  writeFileSync(
    join(real, "package.json"),
    JSON.stringify({ name, version: "1.0.0", type: "module", exports: { "./module": "./mod.js" } }),
  );
  for (const [file, source] of Object.entries(files)) {
    writeFileSync(join(real, file), source);
  }
  mkdirSync(join(root, "node_modules"), { recursive: true });
  symlinkSync(real, join(root, "node_modules", name), "dir");
  return real;
}

describe("resolveModuleEntry and symlinked packages", () => {
  it("resolveModuleEntry returns the entry under the real directory of a symlinked package", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-app-real-")));
    try {
      const root = join(base, "game");
      const real = linkPackage(join(base, "store"), root, "mod-linked", {
        "mod.js": moduleSource("linked"),
      });
      expect(resolveModuleEntry(root, "mod-linked")).toBe(join(realpathSync(real), "mod.js"));
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("resolveModuleEntry gives each of two symlinked packages its own real directory", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-app-real-")));
    try {
      const root = join(base, "game");
      const store = join(base, "store");
      const realA = linkPackage(store, root, "mod-a", { "mod.js": moduleSource("a") });
      const realB = linkPackage(store, root, "mod-b", { "mod.js": moduleSource("b") });
      expect(resolveModuleEntry(root, "mod-a")).toBe(join(realpathSync(realA), "mod.js"));
      expect(resolveModuleEntry(root, "mod-b")).toBe(join(realpathSync(realB), "mod.js"));
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("a symlink-keeping loader imports the entry and its sibling dep through the returned path", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-app-real-")));
    try {
      const root = join(base, "game");
      const store = join(base, "store");
      // The dep sits next to the package, as in the pnpm store. The game cannot see it.
      const depDir = join(store, "node_modules", "mod-dep");
      mkdirSync(depDir, { recursive: true });
      writeFileSync(
        join(depDir, "package.json"),
        JSON.stringify({ name: "mod-dep", version: "1.0.0", type: "module", main: "./index.js" }),
      );
      writeFileSync(join(depDir, "index.js"), "export const answer = 42;\n");
      linkPackage(store, root, "mod-sib", {
        "mod.js": 'import { answer } from "mod-dep";\nexport default answer;\n',
      });
      const href = pathToFileURL(resolveModuleEntry(root, "mod-sib")).href;
      const run = spawnSync(
        process.execPath,
        [
          "--preserve-symlinks",
          "--input-type=module",
          "-e",
          `const m = await import(${JSON.stringify(href)}); console.log(m.default);`,
        ],
        { encoding: "utf-8", cwd: base },
      );
      expect({ status: run.status, out: run.stdout.trim() }).toEqual({ status: 0, out: "42" });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("resolveModuleEntry puts a real-directory package under the real root", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-app-real-")));
    try {
      const realRoot = join(base, "real-game");
      installPackage(
        realRoot,
        "mod-plain",
        { exports: { "./module": "./mod.js" } },
        { "mod.js": moduleSource("plain") },
      );
      const linkedRoot = join(base, "linked-game");
      symlinkSync(realRoot, linkedRoot, "dir");
      expect(resolveModuleEntry(linkedRoot, "mod-plain")).toBe(
        join(realpathSync(linkedRoot), "node_modules", "mod-plain", "mod.js"),
      );
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("a missing package keeps the open ENOENT on its package.json while a symlinked package beside it resolves to its real directory", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-app-real-")));
    try {
      const root = join(base, "game");
      const real = linkPackage(join(base, "store"), root, "mod-here", {
        "mod.js": moduleSource("here"),
      });
      expect(resolveModuleEntry(root, "mod-here")).toBe(join(realpathSync(real), "mod.js"));
      let caught: unknown;
      try {
        resolveModuleEntry(root, "mod-gone");
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({
        code: "ENOENT",
        syscall: "open",
        message: expect.stringContaining(join(root, "node_modules", "mod-gone", "package.json")),
      });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
