/**
 * The `ssr.noExternal` walk survives a package that changes while it is read: a linked package can
 * lose a folder or a file between its listing and its read. Only a missing entry is skipped.
 * A real `resolveConfig` of a temp root; files and reads are real. A wrapper around the real
 * `readdirSync` changes the disk at a certain moment and returns the real entries sorted by name, so
 * the `a-…` entry that goes away is always read before the `b-…` one.
 */

import fs, {
  chmodSync,
  Dirent,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { resolveConfig } from "./isolated-server.js";

const ENGINE_IMPORT =
  'import { defineSystem } from "#gwen/system";\nexport const x = defineSystem;\n';
const PLAIN_IMPORT = "export const x = 1;\n";
const ROOT_REASON = "root reads a folder or a file with no permission";
const isRoot = process.getuid?.() === 0;
const realReaddirSync = fs.readdirSync;

const roots: string[] = [];
const locked: string[] = [];

afterEach(() => {
  Object.assign(fs, { readdirSync: realReaddirSync });
  syncBuiltinESMExports();
  for (const path of locked.splice(0)) chmodSync(path, 0o700);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function openRoot(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-ssr-walk-")));
  roots.push(root);
  write(join(root, "gwen.config.ts"), "export default { modules: [] };\n");
  write(join(root, "package.json"), '{"name":"project","private":true,"type":"module"}');
  return root;
}

/** Write a package of `<root>/node_modules` that peers on core, with `files`. */
function writePlugin(root: string, name: string, files: Record<string, string>): string {
  const dir = join(root, "node_modules", name);
  const manifest = { name, version: "0.0.0", peerDependencies: { "@gwenjs/core": "*" } };
  write(join(dir, "package.json"), JSON.stringify(manifest));
  for (const [file, content] of Object.entries(files)) write(join(dir, file), content);
  return dir;
}

/** Remove every permission of `path` until the end of the test. */
function lock(path: string): void {
  chmodSync(path, 0o000);
  locked.push(path);
}

function nameOf(entry: unknown): string {
  return entry instanceof Dirent ? entry.name : String(entry);
}

/** Run `change` once, just before or just after the first listing of `folder`. */
function changeAround(folder: string, moment: "before" | "after", change: () => void): void {
  let pending = true;
  const changeAt = (now: "before" | "after", path: unknown): void => {
    if (!pending || now !== moment || path !== folder) return;
    pending = false;
    change();
  };
  const readdirSync = new Proxy(realReaddirSync, {
    apply(target, thisArg, args: unknown[]) {
      changeAt("before", args[0]);
      const listing: unknown = Function.prototype.apply.call(target, thisArg, args);
      changeAt("after", args[0]);
      if (!Array.isArray(listing)) return listing;
      return listing.sort((a: unknown, b: unknown) => (nameOf(a) < nameOf(b) ? -1 : 1));
    },
  });
  Object.assign(fs, { readdirSync });
  syncBuiltinESMExports();
}

/** The package names of the resolved `ssr.noExternal` of a build config of `root`. */
async function pluginNames(root: string): Promise<string[]> {
  const resolved = await resolveConfig(
    { root, configFile: false, logLevel: "silent", plugins: gwen(), build: { ssr: true } },
    "build",
  );
  const value = resolved.ssr.noExternal;
  if (value === undefined || value === true) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.filter((entry): entry is string => typeof entry === "string").sort();
}

describe("ssr.noExternal walk of a package that changes", () => {
  it("reads the rest of a package when a listed folder is gone", async () => {
    const root = openRoot();
    const dir = writePlugin(root, "plugin", {
      "a-gone/index.js": PLAIN_IMPORT,
      "b-next.js": ENGINE_IMPORT,
    });
    const gone = join(dir, "a-gone");
    changeAround(dir, "after", () => rmSync(gone, { recursive: true }));

    await expect(pluginNames(root)).resolves.toEqual(["plugin"]);
    expect(existsSync(gone)).toBe(false);
  });

  it("reads the rest of a package when a listed file is gone", async () => {
    const root = openRoot();
    const dir = writePlugin(root, "plugin", {
      "a-gone.js": PLAIN_IMPORT,
      "b-next.js": ENGINE_IMPORT,
    });
    const gone = join(dir, "a-gone.js");
    changeAround(dir, "after", () => rmSync(gone));

    await expect(pluginNames(root)).resolves.toEqual(["plugin"]);
    expect(existsSync(gone)).toBe(false);
  });

  it("finds the next package when a scope folder is gone", async () => {
    const root = openRoot();
    writePlugin(root, "@a-gone/inner", { "index.js": PLAIN_IMPORT });
    writePlugin(root, "b-plugin", { "index.js": ENGINE_IMPORT });
    const gone = join(root, "node_modules", "@a-gone");
    changeAround(gone, "before", () => rmSync(gone, { recursive: true }));

    await expect(pluginNames(root)).resolves.toEqual(["b-plugin"]);
    expect(existsSync(gone)).toBe(false);
  });

  it("reads the rest of a package when a listed folder became a file", async () => {
    const root = openRoot();
    const dir = writePlugin(root, "plugin", {
      "a-gone/index.js": PLAIN_IMPORT,
      "b-next.js": ENGINE_IMPORT,
    });
    const gone = join(dir, "a-gone");
    changeAround(dir, "after", () => {
      rmSync(gone, { recursive: true });
      writeFileSync(gone, "");
    });

    await expect(pluginNames(root)).resolves.toEqual(["plugin"]);
    expect(statSync(gone).isFile()).toBe(true);
  });

  it("rejects with EACCES on an unreadable folder after a gone one", async (context) => {
    context.skip(isRoot, ROOT_REASON);
    const root = openRoot();
    const dir = writePlugin(root, "plugin", {
      "a-gone/index.js": PLAIN_IMPORT,
      "b-locked/index.js": ENGINE_IMPORT,
    });
    const gone = join(dir, "a-gone");
    lock(join(dir, "b-locked"));
    changeAround(dir, "after", () => rmSync(gone, { recursive: true }));

    await expect(pluginNames(root)).rejects.toMatchObject({ code: "EACCES" });
    expect(existsSync(gone)).toBe(false);
  });

  it("rejects with EACCES on an unreadable file after a gone one", async (context) => {
    context.skip(isRoot, ROOT_REASON);
    const root = openRoot();
    const dir = writePlugin(root, "plugin", {
      "a-gone.js": PLAIN_IMPORT,
      "b-locked.js": ENGINE_IMPORT,
    });
    const gone = join(dir, "a-gone.js");
    lock(join(dir, "b-locked.js"));
    changeAround(dir, "after", () => rmSync(gone));

    await expect(pluginNames(root)).rejects.toMatchObject({ code: "EACCES" });
    expect(existsSync(gone)).toBe(false);
  });

  it("rejects with EACCES on an unreadable scope after a gone one", async (context) => {
    context.skip(isRoot, ROOT_REASON);
    const root = openRoot();
    writePlugin(root, "@a-gone/inner", { "index.js": PLAIN_IMPORT });
    writePlugin(root, "@b-locked/inner", { "index.js": ENGINE_IMPORT });
    const gone = join(root, "node_modules", "@a-gone");
    lock(join(root, "node_modules", "@b-locked"));
    changeAround(gone, "before", () => rmSync(gone, { recursive: true }));

    await expect(pluginNames(root)).rejects.toMatchObject({ code: "EACCES" });
    expect(existsSync(gone)).toBe(false);
  });
});
