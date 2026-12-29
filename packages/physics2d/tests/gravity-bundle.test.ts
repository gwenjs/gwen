/** A game not calling `useGravity` ships none of it. On the source: `dist` never has it yet. */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const sources = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");
const entryFile = path.join(sources, "index.ts");
const source = path.join(sources, "composables/use-gravity.ts");

/** A production game made of `lines`. Every module of the package keeps its side effects. */
async function bundle(root: string, lines: readonly string[]) {
  const entry = path.join(root, "game.js");
  writeFileSync(entry, lines.join("\n"));
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    define: { __GWEN_DEV__: "false" },
    plugins: [
      {
        // `sideEffects: false` would drop a top-level side effect of a file, and hide it here.
        name: "gravity-side-effects",
        transform: (code, id) =>
          id.startsWith(sources) ? { code, moduleSideEffects: true } : null,
      },
    ],
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ["es"] },
      rollupOptions: {
        external: [/^@gwenjs\//, /^#gwen\//],
        treeshake: { moduleSideEffects: (_id, external) => !external },
      },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const chunks = outputs
    .flatMap((output) => ("output" in output ? output.output : []))
    .flatMap((chunk) => (chunk.type === "chunk" ? [chunk] : []));
  return {
    code: chunks.map((chunk) => chunk.code).join("\n"),
    bytes: chunks.reduce((sum, chunk) => sum + (chunk.modules[source]?.renderedLength ?? 0), 0),
  };
}

describe("useGravity in a 2D bundle", () => {
  it("no useGravity, no code of it", async () => {
    expect(existsSync(source), `${source} is missing`).toBe(true);
    const root = mkdtempSync(path.join(tmpdir(), "gwen-gravity-bundle-"));
    try {
      const game = (name: string) =>
        bundle(root, [
          `import { ${name} } from ${JSON.stringify(entryFile)};`,
          `console.log(${name});`,
        ]);
      const unused = await game("usePhysics2D");
      const used = await game("useGravity");
      expect([unused.bytes, unused.code.includes("physics_set_gravity")]).toEqual([0, false]);
      // The index alone brings no scene entry, so no scene feature: only the composable does.
      expect(unused.code).not.toContain("#gwen/scene");
      expect(used.bytes).toBeGreaterThan(0);
      expect(used.code).toContain("physics_set_gravity(");
      expect(used.code).toContain("#gwen/scene");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
