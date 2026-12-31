/**
 * @file Default loader and `@gwenjs/app/resolve` entry for `<pkg>/module`.
 *
 * Real packages live under a temp `node_modules`. The directory is removed
 * in `finally`.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { resolveModuleEntry } from "../src/module-entry";
import * as resolveEntry from "../src/resolve";

function moduleSource(label: string): string {
  return [
    "export default {",
    `  meta: { name: ${JSON.stringify(label)} },`,
    `  setup() {},`,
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

describe("@gwenjs/app/resolve entry", () => {
  it("exports resolveModuleEntry as a function", () => {
    expect(typeof resolveEntry.resolveModuleEntry).toBe("function");
  });
});

describe("GwenApp default module loader", () => {
  it('loads a package from its ./module entry, not from "."', () => {
    const root = mkdtempSync(join(tmpdir(), "gwen-app-entry-"));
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
      expect(resolveModuleEntry(root, "mod-split")).toBe(
        join(realpathSync(root), "node_modules", "mod-split", "mod.js"),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects with the module-entry code and the package name when the package has no ./module export", () => {
    const root = mkdtempSync(join(tmpdir(), "gwen-app-entry-"));
    const name = "mod-dot-only";
    try {
      installPackage(
        root,
        name,
        { exports: { ".": "./index.js" } },
        { "index.js": moduleSource("dot-only") },
      );
      const resolve = () => resolveModuleEntry(root, name);
      expect(resolve).toThrow(expect.objectContaining({ code: "APP:MODULE_ENTRY_MISSING" }));
      expect(resolve).toThrow(name);
      expect(resolve).toThrow("./module");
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
