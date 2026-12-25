/**
 * A game that defines a table and does not use it ships no byte of it, checked on `dist`.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(pkgRoot, "dist/index.js");

/**
 * The bundle of the game entry of `root`, built by the bundler of the repo. Its comments name the
 * path of the entry, so two bundles compare only when they share the root.
 */
async function bundle(root: string, lines: readonly string[]): Promise<string> {
  const entry = path.join(root, "game.js");
  writeFileSync(entry, lines.join("\n"));
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    define: { __GWEN_DEV__: "false" },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ["es"] },
      // The root of physics-core is bundled: its dist says that a table can leave.
      rollupOptions: { external: [/^@gwenjs\/(?!physics-core$)/, /^#gwen\//] },
    },
    resolve: { alias: [{ find: /^@gwenjs\/physics-core$/, replacement: dist }] },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((output) => ("output" in output ? output.output : []))
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
}

describe("defineCollisions in a bundle", () => {
  // Needs `pnpm build` (CI builds before it tests). A missing build FAILS here: it never skips.
  it("an unused table leaves the bundle", async () => {
    expect(existsSync(dist), `${dist} is missing: run pnpm build first`).toBe(true);
    expect(readFileSync(dist, "utf8")).toMatch(/\bdefineCollisions\b/);
    const load = `import { defineCollisions } from ${JSON.stringify(dist)};`;
    const game = 'console.log("game");';

    const root = mkdtempSync(path.join(tmpdir(), "gwen-collision-bundle-"));

    try {
      const bare = await bundle(root, [game]);
      const unused = await bundle(root, [
        load,
        'const Unused = defineCollisions({ unusedLeft: ["unusedRight"], unusedRight: [] });',
        game,
      ]);
      const used = await bundle(root, [
        load,
        'const Used = defineCollisions({ usedLeft: ["usedRight"], usedRight: [] });',
        'console.log("game", Used.usedLeft.filter);',
      ]);

      expect(unused).toBe(bare);
      expect(used).toContain("usedRight");
      expect(used).toContain("PHYSICS:INVALID_COLLISION_GROUPS");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("unused package table", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "gwen-collision-bundle-"));
    try {
      for (const name of ["physics2d", "physics3d"]) {
        const entry = path.join(pkgRoot, "..", name, "dist/index.js");
        expect(existsSync(entry), `${entry} is missing: run pnpm build first`).toBe(true);
        expect(readFileSync(entry, "utf8"), name).toMatch(/\bdefineCollisions\b/);
        const load = `import { defineCollisions } from ${JSON.stringify(entry)};`;
        const game = 'console.log("game");';

        const bare = await bundle(root, [load, game]);
        const unused = await bundle(root, [
          load,
          'const Unused = defineCollisions({ unusedLeft: ["unusedRight"], unusedRight: [] });',
          game,
        ]);
        const used = await bundle(root, [
          load,
          'const Used = defineCollisions({ usedLeft: ["usedRight"], usedRight: [] });',
          'console.log("game", Used.usedLeft.filter);',
        ]);

        expect(unused, name).toBe(bare);
        expect(used, name).toContain("usedRight");
        expect(used, name).toContain("PHYSICS:INVALID_COLLISION_GROUPS");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
