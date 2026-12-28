/** The drawing types of `@gwenjs/schema`, on the real build of the package. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { build, loadConfigFromFile, type Plugin, type PluginOption } from "vite";
import dts from "vite-plugin-dts";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

const DRAWING_TYPES = [
  "HexColor",
  "VisualStyle",
  "BoxLook",
  "ImageLook",
  "VisualHandle",
  "VisualEntry",
  "HudEntry",
  "LookSubject",
  "Look",
  "GwenContractEntries",
  "GwenImplements",
];

function isDtsPlugin(option: PluginOption): boolean {
  if (typeof option !== "object" || option === null || !("name" in option)) return false;
  return option.name === "vite:dts";
}

/** The `vite.config.ts` of the package, written to `outDir`. Its declaration plugin is left out. */
async function buildInto(outDir: string, extra: PluginOption[]): Promise<void> {
  const env = { command: "build", mode: "production" } as const;
  const loaded = await loadConfigFromFile(env, join(root, "vite.config.ts"));
  if (loaded === null) return expect.fail("no vite.config.ts");
  const plugins = loaded.config.plugins ?? [];
  const kept = plugins.filter((plugin) => !isDtsPlugin(plugin));
  expect(kept, "the declaration plugin of the config").toHaveLength(plugins.length - 1);
  await build({
    ...loaded.config,
    configFile: false,
    root,
    logLevel: "silent",
    plugins: [...kept, ...extra],
    build: { ...loaded.config.build, outDir, emptyOutDir: true },
  });
}

async function inTemp(use: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "schema-visual-"));
  try {
    await use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The names a declaration file exports that lead to a declaration. */
function exportedNames(file: string): string[] {
  const program = ts.createProgram([file], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    types: [],
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const entry = source && checker.getSymbolAtLocation(source);
  if (entry === undefined) return expect.fail(`${file} is not a module`);
  return checker.getExportsOfModule(entry).flatMap((symbol) => {
    const alias = (symbol.flags & ts.SymbolFlags.Alias) !== 0;
    const target = alias ? checker.getAliasedSymbol(symbol) : symbol;
    return target.declarations === undefined ? [] : [symbol.name];
  });
}

function snapshotTypes(): string[] {
  const snapshot: unknown = JSON.parse(readFileSync(join(root, "public-api.snap.json"), "utf8"));
  if (typeof snapshot !== "object" || snapshot === null || !("." in snapshot)) {
    return expect.fail("public-api.snap.json has no root entry");
  }
  const entry = snapshot["."];
  if (typeof entry !== "object" || entry === null || !("types" in entry)) {
    return expect.fail("the root entry has no types list");
  }
  return Array.isArray(entry.types) ? entry.types.map(String) : expect.fail("types is not a list");
}

/** Each JavaScript file of a build, by path. */
function javascript(dir: string): Record<string, string> {
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js") || file.endsWith(".cjs"))
    .sort();
  return Object.fromEntries(files.map((file) => [file, readFileSync(join(dir, file), "utf8")]));
}

const DRAWING_EXPORT =
  /export\s+(?:type\s+)?(?:\{[^}]*\}|\*)\s+from\s+["']\.\/(?:visual|contract-entries)(?:\.js)?["'];/g;

describe("drawing types of the built schema", () => {
  it("the built schema declares the drawing types", async () => {
    await inTemp(async (out) => {
      const declarations = dts({
        include: ["src"],
        outDir: out,
        insertTypesEntry: false,
        pathsToAliases: false,
      });
      await buildInto(out, [declarations]);
      const built = exportedNames(join(out, "src/index.d.ts"));
      expect(built).toEqual(expect.arrayContaining(DRAWING_TYPES));
      expect(snapshotTypes()).toEqual(expect.arrayContaining(DRAWING_TYPES));
    });
  }, 120_000);

  it("the drawing types add no byte of JavaScript", async () => {
    await inTemp(async (dir) => {
      // A set: the config builds one time for each format.
      const removed = new Set<string>();
      const strip: Plugin = {
        name: "test:no-drawing-exports",
        enforce: "pre",
        transform(code, id) {
          if (id !== join(root, "src/index.ts")) return null;
          const without = code.replace(DRAWING_EXPORT, (statement) => {
            removed.add(statement);
            return "";
          });
          return { code: without, map: null };
        },
      };
      await buildInto(join(dir, "with"), []);
      await buildInto(join(dir, "without"), [strip]);
      expect(removed.size, "export statements removed from src/index.ts").toBe(2);
      const emitted = javascript(join(dir, "with"));
      expect(Object.keys(emitted)).toEqual(expect.arrayContaining(["index.js", "index.cjs"]));
      expect(emitted).toEqual(javascript(join(dir, "without")));
    });
  }, 120_000);
});
