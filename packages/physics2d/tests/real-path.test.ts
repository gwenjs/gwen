import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const composablesDir = join(dirname(fileURLToPath(import.meta.url)), "composables");

// Built from parts so this file holds none of the forbidden tokens it looks for.
const FORBIDDEN: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: ["vi", "mock"].join("."), pattern: new RegExp(["vi", "mock\\b"].join("\\.")) },
  { name: ["vi", "fn"].join("."), pattern: new RegExp(["vi", "fn\\b"].join("\\.")) },
  {
    name: ["as", "unknown", "as"].join(" "),
    pattern: new RegExp(["as", "unknown", "as\\b"].join("\\s+")),
  },
];

describe("physics2d composable tests run on the real path", () => {
  it("no physics2d composable test mocks or casts", () => {
    const offences: string[] = [];
    for (const name of readdirSync(composablesDir).sort()) {
      if (!name.endsWith(".test.ts")) continue;
      const text = readFileSync(join(composablesDir, name), "utf8");
      for (const { name: token, pattern } of FORBIDDEN) {
        if (pattern.test(text)) offences.push(`${name}: ${token}`);
      }
    }
    expect(offences).toEqual([]);
  });
});
