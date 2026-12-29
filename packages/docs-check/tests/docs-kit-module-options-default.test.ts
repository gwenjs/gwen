import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function pageText(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

const NEVER_DEFAULT = "Options extends object = Record<string, never>";
const UNKNOWN_DEFAULT = /Options extends object = Record<string, unknown>/;

describe("kit api page, module Options default", () => {
  it("en kit api page defaults module Options to Record string never", () => {
    const file = "docs/api/kit.md";
    const text = pageText(file);
    expect(text, `${file}: defineGwenModule`).toContain(
      `function defineGwenModule<Options extends object & { modules?: never } = Record<string, never>,`,
    );
    expect(text, `${file}: GwenModuleDefinition`).toContain(
      `interface GwenModuleDefinition<${NEVER_DEFAULT}> {`,
    );
    expect(text, `${file}: no unknown default`).not.toMatch(UNKNOWN_DEFAULT);
  });

  it("fr kit api page defaults module Options to Record string never", () => {
    const file = "docs/fr/api/kit.md";
    const text = pageText(file);
    expect(text, `${file}: defineGwenModule`).toContain(
      `function defineGwenModule<Options extends object & { modules?: never } = Record<string, never>,`,
    );
    expect(text, `${file}: GwenModule`).toContain(`type GwenModule<${NEVER_DEFAULT}> =`);
    expect(text, `${file}: GwenModuleDefinition`).toContain(
      `interface GwenModuleDefinition<${NEVER_DEFAULT}> {`,
    );
    expect(text, `${file}: no unknown default`).not.toMatch(UNKNOWN_DEFAULT);
  });
});
