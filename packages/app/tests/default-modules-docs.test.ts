import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function migrationOf(file: string): string {
  const text = readFileSync(fileURLToPath(new URL(`../../../${file}`, import.meta.url)), "utf-8");
  const start = text.indexOf("\n## Migration");
  if (start < 0) return "";
  const rest = text.slice(start + 1);
  const next = rest.indexOf("\n## ", 1);
  return next < 0 ? rest : rest.slice(0, next);
}

describe("api docs of the app", () => {
  it("both api docs have a Migration section", () => {
    for (const file of ["docs/api/app.md", "docs/fr/api/app.md"]) {
      const section = migrationOf(file);
      expect(section, file).toContain("`RenderHostPlugin`");
      expect(section, file).toContain("`ScreenPlugin`");
      expect(section, file).toContain("`@gwenjs/renderer-core`");
      expect(section, file).toContain("`GwenApp.plugins`");
    }
  });
});

const JSDOC_FILES = [
  "packages/app/src/index.ts",
  "packages/app/src/types.ts",
  "packages/physics2d/src/module.ts",
  "packages/physics3d/src/module.ts",
  "packages/camera-core/src/module.ts",
] as const;

/** The `defineConfig(` examples of a file's JSDoc blocks. The `GwenModuleEntry` block has none. */
function configExamples(file: string): string[] {
  const text = readFileSync(fileURLToPath(new URL(`../../../${file}`, import.meta.url)), "utf-8");
  return (text.match(/\/\*\*[\s\S]*?\*\//g) ?? []).filter((block) =>
    block.includes("defineConfig("),
  );
}

describe("module examples in JSDoc", () => {
  it("no JSDoc modules array holds a quoted string", () => {
    for (const file of JSDOC_FILES) {
      const blocks = configExamples(file);
      expect(blocks.length, file).toBeGreaterThan(0);
      for (const block of blocks) {
        for (const match of block.matchAll(/modules:\s*\[([^\]]*)\]/g)) {
          expect(match[1], file).not.toMatch(/['"`]/);
        }
      }
    }
  });
});

const read = (file: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../${file}`, import.meta.url)), "utf-8");

/** The lines of `vite/src/index.ts` that the custom module pages cite, with what each one holds. */
const INDEX_CITES: ReadonlyMap<number, string> = new Map([
  [282, "swap.take(() => (projectRoot = viteRoot = loading));"],
  [472, 'match: (file) => path.resolve(file) === path.resolve(projectRoot, "gwen.config.ts"),'],
  [473, "code: ViteErrorCodes.HMR_CONFIG_CHANGED,"],
  [481, 'return underDir(path.resolve(projectRoot, dir ?? "src/modules"), file);'],
  [483, "code: ViteErrorCodes.HMR_MODULE_CHANGED,"],
]);

describe("contract entries in the docs", () => {
  it("pages cite the watch codes", () => {
    const source = read("packages/vite/src/index.ts").split("\n");
    for (const file of ["docs/kit/custom-module.md", "docs/fr/kit/custom-module.md"]) {
      const cites = [...read(file).matchAll(/packages\/vite\/src\/index\.ts:(\d+)/g)].map((m) =>
        Number(m[1]),
      );
      expect(new Set(cites), file).toEqual(new Set(INDEX_CITES.keys()));
      for (const line of cites) {
        expect(source[line - 1]?.trim(), `${file} cites ${line}`).toBe(INDEX_CITES.get(line));
      }
    }
  });

  it("pages document entries", () => {
    for (const file of ["docs/kit/custom-module.md", "docs/fr/kit/custom-module.md"]) {
      const page = read(file);
      expect(page, file).toContain('implements: { visual: "');
      expect(page, file).toContain('contracts: { visual: "');
      expect(page, file).toContain("#gwen/visual");
      expect(page, file).toContain("APP:CONFIG_INVALID");
      expect(page, file).toContain("implements?: GwenImplements");
    }
    for (const file of ["docs/api/app.md", "docs/fr/api/app.md"]) {
      expect(read(file), file).toContain("| `contracts` |");
    }
  });
});
