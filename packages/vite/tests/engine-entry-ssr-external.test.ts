/**
 * The `gwen` plugin adds to `ssr.noExternal` the packages of `<root>/node_modules` that peer on
 * `@gwenjs/core` and import an engine entry (`#gwen/<x>`), so Node never loads them natively.
 * Hermetic: a real `resolveConfig` of a temp root holding hand-made packages, no server, no build.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { InlineConfig } from "vite";
import { describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { resolveConfig } from "./isolated-server.js";

type SsrOptions = NonNullable<InlineConfig["ssr"]>;

const CORE_PEER = { "@gwenjs/core": "*" };
const ENGINE_IMPORT =
  'import { defineSystem } from "#gwen/system";\nexport const x = defineSystem;\n';
const PLAIN_IMPORT = "export const x = 1;\n";

function write(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

interface PackageSpec {
  peer: boolean;
  file: string;
  content: string;
}

/** Write `<dir>/package.json` and one source file. */
function writePackage(dir: string, name: string, spec: PackageSpec): void {
  const manifest = {
    name,
    version: "0.0.0",
    type: "module",
    exports: { ".": `./${spec.file}` },
    ...(spec.peer ? { peerDependencies: CORE_PEER } : {}),
  };
  write(join(dir, "package.json"), JSON.stringify(manifest));
  write(join(dir, spec.file), spec.content);
}

function openRoot(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-engine-entry-ssr-")));
  write(join(root, "gwen.config.ts"), "export default { modules: [] };\n");
  write(join(root, "package.json"), '{"name":"project","private":true,"type":"module"}');
  return root;
}

/** The resolved `ssr.noExternal` of a build config of `root`, `[]` when Vite left it unset. */
async function noExternalOf(
  root: string,
  ssr?: SsrOptions,
): Promise<ReadonlyArray<string | RegExp> | true> {
  const resolved = await resolveConfig(
    {
      root,
      configFile: false,
      logLevel: "silent",
      plugins: gwen(),
      build: { ssr: true },
      ...(ssr === undefined ? {} : { ssr }),
    },
    "build",
  );
  const value = resolved.ssr.noExternal;
  if (value === true) return true;
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function names(list: ReadonlyArray<string | RegExp> | true): string[] {
  if (list === true) throw new Error("noExternal is true");
  return list.filter((entry): entry is string => typeof entry === "string").sort();
}

describe("engine entry ssr.noExternal", () => {
  it("adds only the packages that peer on core and import #gwen/ to ssr.noExternal", async () => {
    const root = openRoot();
    try {
      const modules = join(root, "node_modules");
      writePackage(join(modules, "plain-plugin"), "plain-plugin", {
        peer: true,
        file: "index.js",
        content: ENGINE_IMPORT,
      });
      writePackage(join(modules, "@scope", "scoped-plugin"), "@scope/scoped-plugin", {
        peer: true,
        file: "index.mjs",
        content: 'export * from "#gwen/core";\n',
      });
      writePackage(join(modules, "@gwenjs", "kit"), "@gwenjs/kit", {
        peer: true,
        file: "index.js",
        content: PLAIN_IMPORT,
      });
      writePackage(join(modules, "@gwenjs", "core"), "@gwenjs/core", {
        peer: true,
        file: "index.js",
        content: ENGINE_IMPORT,
      });
      writePackage(join(modules, "peer-only"), "peer-only", {
        peer: true,
        file: "index.js",
        content: PLAIN_IMPORT,
      });
      writePackage(join(modules, "gwen-no-peer"), "gwen-no-peer", {
        peer: false,
        file: "index.js",
        content: ENGINE_IMPORT,
      });
      // `#gwen/` only inside a nested node_modules: not the package's own file.
      writePackage(join(modules, "nested-only"), "nested-only", {
        peer: true,
        file: "index.js",
        content: PLAIN_IMPORT,
      });
      write(join(modules, "nested-only", "node_modules", "dep", "index.js"), ENGINE_IMPORT);

      expect(names(await noExternalOf(root))).toEqual(["@scope/scoped-plugin", "plain-plugin"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }

    // A project with none of them gets no added entry.
    const bare = openRoot();
    try {
      writePackage(join(bare, "node_modules", "@gwenjs", "kit"), "@gwenjs/kit", {
        peer: true,
        file: "index.js",
        content: PLAIN_IMPORT,
      });
      expect(await noExternalOf(bare)).toEqual([]);
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });

  it("keeps a user ssr.noExternal and adds the plugin package", async () => {
    const root = openRoot();
    try {
      writePackage(join(root, "node_modules", "plain-plugin"), "plain-plugin", {
        peer: true,
        file: "index.js",
        content: ENGINE_IMPORT,
      });
      const pattern = /^user-pattern$/;
      expect(names(await noExternalOf(root, { noExternal: "user-string" }))).toEqual([
        "plain-plugin",
        "user-string",
      ]);
      const withRegExp = await noExternalOf(root, { noExternal: pattern });
      expect(withRegExp).toContain(pattern);
      expect(names(withRegExp)).toEqual(["plain-plugin"]);
      expect(names(await noExternalOf(root, { noExternal: ["a", "b"] }))).toEqual([
        "a",
        "b",
        "plain-plugin",
      ]);
      expect(await noExternalOf(root, { noExternal: true })).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds a plugin package behind a symlink of node_modules", async () => {
    const root = openRoot();
    try {
      const elsewhere = join(root, "workspace", "real-plugin");
      writePackage(elsewhere, "linked-plugin", {
        peer: true,
        file: "index.js",
        content: ENGINE_IMPORT,
      });
      mkdirSync(join(root, "node_modules"), { recursive: true });
      symlinkSync(elsewhere, join(root, "node_modules", "linked-plugin"), "dir");
      expect(names(await noExternalOf(root))).toEqual(["linked-plugin"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
