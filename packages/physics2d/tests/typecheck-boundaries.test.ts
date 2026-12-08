import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const srcDir = join(dirname(fileURLToPath(import.meta.url)), "../src");

/** Every `.ts` file under `dir`, with its text. */
function sources(dir: string): { file: string; text: string }[] {
  const found: { file: string; text: string }[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sources(path));
    else if (entry.name.endsWith(".ts") && existsSync(path)) {
      found.push({ file: path.slice(srcDir.length + 1), text: readFileSync(path, "utf8") });
    }
  }
  return found;
}

describe("physics2d source boundaries", () => {
  it("physics2d source imports nothing from core internal", () => {
    const files = sources(srcDir);
    expect(files.map((entry) => entry.file)).toContain("plugin/index.ts");
    const offenders = files
      .filter((entry) => /from\s+["']@gwenjs\/core\/internal["']/.test(entry.text))
      .map((entry) => entry.file);
    expect(offenders).toEqual([]);
  });

  it("physics2d source holds no bridge cast", () => {
    const files = sources(srcDir);
    expect(files.map((entry) => entry.file)).toContain("plugin/index.ts");
    const offenders = files
      .filter((entry) => /as WasmEnginePhysics2D|as WebAssembly\.Memory/.test(entry.text))
      .map((entry) => entry.file);
    expect(offenders).toEqual([]);
  });
});
