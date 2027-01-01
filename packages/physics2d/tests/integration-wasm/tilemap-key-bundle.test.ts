/** The shared key warning is dev only. On the source: `dist` never has it yet. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, it } from "vitest";

const entryFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/index.ts");

/** The code of a game that takes the plugin, with `__GWEN_DEV__` set to `dev`. */
async function bundle(root: string, dev: boolean): Promise<string> {
  const entry = path.join(root, "game.js");
  writeFileSync(
    entry,
    `import { Physics2DPlugin } from ${JSON.stringify(entryFile)};\nconsole.log(Physics2DPlugin);\n`,
  );
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    define: { __GWEN_DEV__: String(dev) },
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

/** A loaded chunk kept with no more than it had: no place. */
const BARE_ENTRY =
  /loadedTilemapChunks\.set\(chunk\.key, \{\s*chunkId,\s*checksum: chunk\.checksum,\s*bodyHandle\s*\}\)/;

it.runIf(__GWEN_DEV__)(
  "only a dev bundle warns",
  async () => {
    const root = mkdtempSync(path.join(tmpdir(), "gwen-tilemap-key-bundle-"));
    try {
      const dev = await bundle(root, true);
      const prod = await bundle(root, false);
      expect(dev).toContain("PHYSICS2D:TILEMAP_KEY_SHARED");
      expect(prod).not.toContain("TILEMAP_KEY_SHARED");
      expect(prod).not.toMatch(/sharedKey/i);
      expect(prod).toMatch(BARE_ENTRY);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  60_000,
);
