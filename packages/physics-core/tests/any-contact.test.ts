/** The dev check of the contact object ships no byte in a production bundle, checked on `dist`. */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(pkgRoot, "dist/index.js");

const GAME = [
  `import { defineCollisions, onAnyContact } from ${JSON.stringify(dist)};`,
  'const Groups = defineCollisions({ player: ["ground"], ground: [] });',
  "onAnyContact((a, b, contact) => console.log(a, b, contact.normalX, Groups.player.filter));",
];

/** The minified bundle of {@link GAME}, with the dev side on or off. */
async function bundle(root: string, dev: boolean): Promise<string> {
  const entry = path.join(root, "game.js");
  writeFileSync(entry, GAME.join("\n"));
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    define: { __GWEN_DEV__: String(dev) },
    build: {
      write: false,
      minify: true,
      lib: { entry, formats: ["es"] },
      rollupOptions: { external: [/^@gwenjs\/(?!physics-core$)/, /^#gwen\//] },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((output) => ("output" in output ? output.output : []))
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
}

describe("onAnyContact in a bundle", () => {
  // Needs `pnpm build` (CI builds before it tests). A missing build FAILS here: it never skips.
  it("check leaves production", async () => {
    expect(existsSync(dist), `${dist} is missing: run pnpm build first`).toBe(true);
    expect(readFileSync(dist, "utf8")).toMatch(/\bonAnyContact\b/);
    const root = mkdtempSync(path.join(tmpdir(), "gwen-contact-bundle-"));
    try {
      const prod = await bundle(root, false);
      // The table stays, with its code object: the code of the check is not one of its keys.
      expect(prod).toContain("PHYSICS:INVALID_COLLISION_GROUPS");
      expect(prod).not.toContain("CONTACT_EXPIRED");
      expect(prod).not.toContain("get normalX");
      // The same reading of a dev bundle finds both.
      const dev = await bundle(root, true);
      expect(dev).toContain("PHYSICS:CONTACT_EXPIRED");
      expect(dev).toContain("get normalX");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
