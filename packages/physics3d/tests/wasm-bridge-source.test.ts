import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const DECLARATION = /^\s*(export\s+)?(interface|type|class)\s+Physics3DWasmBridge\b/m;

function listTs(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listTs(full));
    else if (entry.name.endsWith(".ts")) files.push(full);
  }
  return files;
}

describe("Physics3DWasmBridge source", () => {
  it("only the generated file declares Physics3DWasmBridge", () => {
    const declaring = listTs(srcRoot)
      .filter((file) => DECLARATION.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(srcRoot, file).split(path.sep).join("/"))
      .sort();
    expect(declaring).toEqual(["plugin/wasm-exports.generated.ts"]);
  });
});
