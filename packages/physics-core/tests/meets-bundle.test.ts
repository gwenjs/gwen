/** A game with no character holds no byte of the memory of `onMeet`, checked on `dist`. */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const core = path.join(pkgRoot, "dist/index.js");

/** The bundle of a game made of `lines`, with physics-core in it too. */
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
      rollupOptions: { external: [/^@gwenjs\/(?!physics-core$)/, /^#gwen\//] },
    },
    resolve: { alias: [{ find: /^@gwenjs\/physics-core$/, replacement: core }] },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((output) => ("output" in output ? output.output : []))
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
}

describe("the memory of onMeet in a bundle", () => {
  // Needs `pnpm build` (CI builds before it tests). A missing build FAILS here: it never skips.
  it("no hero, no meets", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "gwen-meets-bundle-"));
    try {
      for (const name of ["physics2d", "physics3d"]) {
        const entry = path.join(pkgRoot, "..", name, "dist/index.js");
        expect(existsSync(entry), `${entry} is missing: run pnpm build first`).toBe(true);
        const from = JSON.stringify(entry);

        const bare = await bundle(root, [
          `import { defineCollisions, useKinematicBody } from ${from};`,
          "console.log(defineCollisions, useKinematicBody);",
        ]);
        const hero = await bundle(root, [
          `import { useCharacterController } from ${from};`,
          "console.log(useCharacterController);",
        ]);

        expect(hero, name).toContain("onMeet");
        // A minified `dist` renames the functions of the memory, not its members. A hero game has
        // this one, so its absence says something.
        expect(hero, name).toContain("get listening()");
        expect(bare, name).not.toContain("get listening()");
        expect(bare, name).not.toContain("onMeet");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
