/** A game that does not call `useCharacterController` ships no byte of it, checked on `dist`. */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/index.js");

/** The bundle of a game made of `lines`, with `dist` in it and its dependencies left out. */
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
      rollupOptions: { external: [/^@gwenjs\//, /^#gwen\//] },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((output) => ("output" in output ? output.output : []))
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
}

describe("useCharacterController in a 2D bundle", () => {
  // Needs `pnpm build` (CI builds before it tests). A missing build FAILS here: it never skips.
  it("unused leaves the bundle", async () => {
    expect(existsSync(dist), `${dist} is missing: run pnpm build first`).toBe(true);
    expect(readFileSync(dist, "utf8")).toMatch(/\buseCharacterController\b/);
    const from = JSON.stringify(dist);
    const root = mkdtempSync(path.join(tmpdir(), "gwen-character-bundle-"));
    try {
      const other = [`import { useKinematicBody } from ${from};`, "console.log(useKinematicBody);"];
      const unused = await bundle(root, other);
      const imported = await bundle(root, [
        `import { useCharacterController } from ${from};`,
        ...other,
      ]);
      const used = await bundle(root, [
        `import { useCharacterController } from ${from};`,
        "console.log(useCharacterController);",
      ]);

      expect(imported).toBe(unused);
      expect(unused).not.toContain("useCharacterController");
      expect(used).toContain("useCharacterController");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
