/** A game not calling the 2D `useJoint` ships none of it. On the source: `dist` never has it yet. */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const sources = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");
const composables = path.join(sources, "composables");
const entryFile = path.join(sources, "index.ts");
const source = path.join(composables, "use-joint.ts");
const neighbour = path.join(composables, "use-character-controller.ts"); // Shares its modules.

/** The chunks of a game. `forced` names the modules whose top-level side effects must stay. */
async function chunksOf(root: string, lines: readonly string[], forced: (id: string) => boolean) {
  const entry = path.join(root, "game.js");
  writeFileSync(entry, lines.join("\n"));
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    define: { __GWEN_DEV__: "false" },
    plugins: [
      {
        // `sideEffects: false` would drop a top-level side effect of the file, and hide it here.
        name: "joint-side-effects",
        transform: (code, id) => (forced(id) ? { code, moduleSideEffects: true } : null),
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
  return outputs
    .flatMap((output) => ("output" in output ? output.output : []))
    .flatMap((chunk) => (chunk.type === "chunk" ? [chunk] : []));
}

async function bundle(root: string, lines: readonly string[]): Promise<string> {
  const chunks = await chunksOf(root, lines, (id) => id === source);
  return chunks.map((chunk) => chunk.code).join("\n");
}

describe("useJoint in a 2D bundle", () => {
  it("unused joint leaves the bundle", async () => {
    expect(existsSync(source), `${source} is missing`).toBe(true);
    const root = mkdtempSync(path.join(tmpdir(), "gwen-joint-bundle-"));
    try {
      const imports = `import { useJoint } from ${JSON.stringify(source)};`;
      const from = JSON.stringify(neighbour);
      const other = [
        `import { useCharacterController } from ${from};`,
        "useCharacterController();",
      ];
      const unused = await bundle(root, other);
      const imported = await bundle(root, [...other, imports]); // Last: same module order.
      const used = await bundle(root, [imports, "console.log(useJoint);"]);
      expect(imported).toBe(unused);
      expect(unused).not.toContain("physics_add_joint(");
      expect(used).toContain("physics_add_joint(");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("unused entry joint leaves the bundle", async () => {
    expect(Object.keys(await import("../src/index"))).toContain("useJoint");
    const root = mkdtempSync(path.join(tmpdir(), "gwen-joint-entry-"));
    try {
      // Every module of the chain keeps its side effects, the barrels too.
      const rendered = async (name: string) => {
        const lines = [
          `import { ${name} } from ${JSON.stringify(entryFile)};`,
          `console.log(${name});`,
        ];
        const chunks = await chunksOf(root, lines, (id) => id.startsWith(sources));
        return chunks.reduce((sum, chunk) => sum + (chunk.modules[source]?.renderedLength ?? 0), 0);
      };
      expect(await rendered("useCharacterController")).toBe(0);
      expect(await rendered("useJoint")).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
