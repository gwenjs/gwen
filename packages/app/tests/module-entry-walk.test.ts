/**
 * @file Where `resolveModuleEntry` looks for a package: where an import from `root` does.
 *
 * Real packages in temp folders, compared with what Node's own `require` finds from the real root.
 */

import { symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveModuleEntry } from "../src/module-entry";
import { manifest, modules, removeFolders, tempFolder, writeFileIn } from "./package-fixture";

afterEach(removeFolders);

const EXPORTS = { "./module": "./module.js" };

/** A package in `dir` with a `./module` entry. Returns the path of that entry. */
function kitIn(dir: string, name: string): string {
  return writeFileIn(manifest(dir, { name, exports: EXPORTS }), "module.js", "") + "/module.js";
}

/** `name` installed in `<dir>/node_modules`. Returns the path of its entry. */
function kit(dir: string, name: string): string {
  return kitIn(modules(dir, name), name);
}

/** The folder `<dir>/<parts>` with its own `package.json`. */
function game(dir: string, ...parts: string[]): string {
  return manifest(path.join(dir, ...parts), { name: "walk-game" });
}

/** What `resolveModuleEntry` gives: the entry, or what it throws. */
function given(root: string, name: string): unknown {
  try {
    return resolveModuleEntry(root, name);
  } catch (error) {
    return error;
  }
}

/** What Node's `require` finds for `<name>/module` from a file of `root`. */
function node(root: string, name: string): string {
  return createRequire(path.join(root, "x.js")).resolve(`${name}/module`);
}

describe("resolveModuleEntry looks where an import from root does", () => {
  it("a game in a repository gets the kit installed at its root, as Node does", () => {
    const repo = game(tempFolder());
    const root = game(repo, "apps", "game");
    const plain = kit(repo, "walk-a1-kit");
    const scoped = kit(repo, "@walk/a1-kit");

    expect([given(root, "walk-a1-kit"), given(root, "@walk/a1-kit")]).toEqual([plain, scoped]);
    expect([node(root, "walk-a1-kit"), node(root, "@walk/a1-kit")]).toEqual([plain, scoped]);
  });

  it("the copy of the game wins and a game with none gets the one above", () => {
    const repo = game(tempFolder());
    const own = game(repo, "apps", "own");
    const none = game(repo, "apps", "none");
    const empty = game(repo, "apps", "empty");
    const above = kit(repo, "walk-a2-kit");
    const mine = kit(own, "walk-a2-kit");
    // A `node_modules/<name>` with no `package.json` holds no copy.
    writeFileIn(modules(empty, "walk-a2-kit"), "README.md", "");

    const roots = [own, none, empty];
    expect(roots.map((root) => given(root, "walk-a2-kit"))).toEqual([mine, above, above]);
    expect(roots.map((root) => node(root, "walk-a2-kit"))).toEqual([mine, above, above]);
  });

  it("a package that names itself is found where Node finds it and nowhere else", () => {
    const name = "walk-a3-self";
    const repo = game(tempFolder());
    const installed = kit(repo, name);
    const pkg = path.join(repo, "apps", "kit");
    const self = kitIn(pkg, name);
    const deep = writeFileIn(path.join(pkg, "src", "deep"), "x.js", "");
    const other = game(pkg, "other");
    const unexported = manifest(path.join(pkg, "unexported"), { name });
    const nulled = manifest(path.join(repo, "apps", "nulled"), { name, exports: null });
    const vendored = writeFileIn(path.join(pkg, "node_modules", "loose"), "x.js", "");

    const roots = [pkg, deep, other, unexported, nulled, vendored];
    const found = [self, self, installed, installed, installed, installed];
    expect(roots.map((root) => given(root, name))).toEqual(found);
    expect(roots.map((root) => node(root, name))).toEqual(found);

    const closed = manifest(path.join(repo, "apps", "closed"), {
      name,
      exports: { ".": "./index.js" },
    });
    expect(given(closed, name)).toMatchObject({ code: "APP:MODULE_ENTRY_MISSING" });
    const broken = manifest(path.join(repo, "apps", "broken"), "{");
    expect(given(broken, name)).toBeInstanceOf(SyntaxError);
  });

  it("a linked game folder finds the kit above its real folder", () => {
    const base = tempFolder();
    const repo = game(base, "repo");
    const real = game(repo, "apps", "game");
    const entry = kit(repo, "walk-a4-kit");
    const linked = path.join(base, "linked-game");
    symlinkSync(real, linked, "dir");

    expect(given(linked, "walk-a4-kit")).toBe(entry);
    expect(node(real, "walk-a4-kit")).toBe(entry);

    for (const root of [linked, path.join(base, "no-such-game")]) {
      expect(given(root, "walk-a4-gone")).toMatchObject({
        code: "ENOENT",
        syscall: "open",
        path: path.join(root, "node_modules", "walk-a4-gone", "package.json"),
      });
    }
  });

  it("the first copy decides and a broken one hides the copy above", () => {
    const repo = game(tempFolder());
    const apps = game(repo, "apps");
    const root = game(apps, "game");
    kit(repo, "walk-a6-closed");
    kit(repo, "walk-a6-broken");
    manifest(modules(apps, "walk-a6-closed"), { name: "walk-a6-closed", exports: {} });
    manifest(modules(apps, "walk-a6-broken"), "{");

    expect(given(root, "walk-a6-closed")).toMatchObject({ code: "APP:MODULE_ENTRY_MISSING" });
    expect(given(root, "walk-a6-broken")).toBeInstanceOf(SyntaxError);
  });
});
