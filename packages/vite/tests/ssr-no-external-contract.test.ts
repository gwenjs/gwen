/**
 * A package with no `@gwenjs/core` peer is added to `ssr.noExternal` when its manifest lists a
 * `@gwenjs/*` package and one of its files names a linked contract entry.
 * Hermetic: a real `resolveConfig` of a temp root holding hand-made packages and one local module
 * that implements `visual`, no server, no build.
 */

import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { resolveConfig } from "./isolated-server.js";

const LINKED_IMPORT = 'import { visual } from "#gwen/visual";\nexport const x = visual;\n';
const CORE_IMPORT =
  'import { defineSystem } from "#gwen/system";\nexport const x = defineSystem;\n';
const ROOT_REASON = "root reads a file with no permission";
const isRoot = process.getuid?.() === 0;

const roots: string[] = [];
const locked: string[] = [];

afterEach(() => {
  for (const path of locked.splice(0)) chmodSync(path, 0o600);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** A project whose local module `draws` implements `visual`. */
function openRoot(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-ssr-contract-")));
  roots.push(root);
  write(join(root, "gwen.config.ts"), "export default { modules: [] };\n");
  write(join(root, "package.json"), '{"name":"project","private":true,"type":"module"}');
  write(
    join(root, "src", "modules", "draw.ts"),
    'export default { meta: { name: "draws" }, implements: { visual: "/src/visual.ts" }, setup() {} };\n',
  );
  return root;
}

/** Write a package of `<root>/node_modules`: the manifest fields `fields` and one source file. */
function writePackage(
  root: string,
  name: string,
  fields: object,
  content: string,
  file = "index.js",
): string {
  const dir = join(root, "node_modules", name);
  write(join(dir, "package.json"), JSON.stringify({ name, version: "0.0.0", ...fields }));
  write(join(dir, file), content);
  return join(dir, file);
}

const DEV_KIT = { devDependencies: { "@gwenjs/core": "*" } };

/** The package names of the resolved `ssr.noExternal` of a build config of `root`. */
async function bundledNames(root: string): Promise<string[]> {
  const resolved = await resolveConfig(
    { root, configFile: false, logLevel: "silent", plugins: gwen(), build: { ssr: true } },
    "build",
  );
  const value = resolved.ssr.noExternal;
  if (value === undefined || value === true) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.filter((entry): entry is string => typeof entry === "string").sort();
}

describe("ssr.noExternal of a linked contract entry", () => {
  it("bundles a linked-entry package through any gwenjs manifest field", async () => {
    const root = openRoot();
    const gwenjs = { "@gwenjs/kit": "*" };
    writePackage(root, "by-dependency", { dependencies: gwenjs }, LINKED_IMPORT);
    writePackage(root, "by-peer", { peerDependencies: gwenjs }, LINKED_IMPORT, "index.mjs");
    writePackage(root, "@scope/by-dev", { devDependencies: gwenjs }, LINKED_IMPORT);
    // A field that is null or not an object counts as empty.
    writePackage(
      root,
      "after-null",
      { dependencies: null, peerDependencies: "x", devDependencies: gwenjs },
      LINKED_IMPORT,
    );
    // The scope is `@gwenjs/`, not a name that starts like it.
    writePackage(root, "lookalike", { dependencies: { "@gwenjs-extra/x": "*" } }, LINKED_IMPORT);

    await expect(bundledNames(root)).resolves.toEqual([
      "@scope/by-dev",
      "after-null",
      "by-dependency",
      "by-peer",
    ]);
  });

  it("keeps out a package that names only core entries", async () => {
    const root = openRoot();
    writePackage(root, "core-only", DEV_KIT, CORE_IMPORT);
    writePackage(root, "draws-kit", DEV_KIT, LINKED_IMPORT);

    await expect(bundledNames(root)).resolves.toEqual(["draws-kit"]);
  });

  it("reads no file of a package with no gwenjs name", async (context) => {
    context.skip(isRoot, ROOT_REASON);
    const root = openRoot();
    const file = writePackage(root, "a-bare", { dependencies: { "left-pad": "*" } }, LINKED_IMPORT);
    chmodSync(file, 0o000);
    locked.push(file);
    writePackage(root, "draws-kit", DEV_KIT, LINKED_IMPORT);

    // A read of the locked file would reject with EACCES.
    await expect(bundledNames(root)).resolves.toEqual(["draws-kit"]);
  });
});
