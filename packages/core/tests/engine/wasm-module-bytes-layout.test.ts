/**
 * Layout of the WASM module runner after the byte-cap helpers moved out of it.
 *
 * The files are read as text. A file that does not exist reads as "", so a
 * missing child file fails on the count of its declarations, not on a read error.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const engine = path.resolve(here, "../../src/engine");
const repoRoot = path.resolve(here, "../../../..");

/** Source text of a file, or "" when the file does not exist. */
function read(file: string): string {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

const runner = read(path.join(engine, "wasm-module-runner.ts"));
const bytes = read(path.join(engine, "wasm-module-bytes.ts"));

const EXPORTED = ["sourceLabel", "wasmMaxBytesError", "wasmByteCapError", "fetchBytes"] as const;
const PRIVATE = [
  "declaredContentLength",
  "cancelBody",
  "readBodyWithinCap",
  "bytesWithinCap",
] as const;

/** How many times `name` is declared at the top level of `source`, split by `export`. */
function declarations(source: string, name: string): { exported: number; plain: number } {
  const pattern = new RegExp(`^(export )?(async )?(function|const) ${name}\\b`, "gm");
  const found = [...source.matchAll(pattern)];
  const exported = found.filter((match) => match[1] !== undefined).length;
  return { exported, plain: found.length - exported };
}

/** Names inside the braces of every value `import { ... } from "<from>"` line of `source`. */
function imports(source: string, from: string): string[][] {
  const pattern = /^import \{([^}]*)\} from "([^"]+)";?$/gm;
  return [...source.matchAll(pattern)]
    .filter((match) => match[2] === from)
    .map((match) =>
      (match[1] ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    );
}

it("wasm-module-bytes exports exactly the four helpers the runner uses", () => {
  for (const name of EXPORTED) {
    expect(declarations(bytes, name), `${name} exported in wasm-module-bytes.ts`).toEqual({
      exported: 1,
      plain: 0,
    });
  }
  for (const name of PRIVATE) {
    expect(declarations(bytes, name), `${name} private in wasm-module-bytes.ts`).toEqual({
      exported: 0,
      plain: 1,
    });
  }
  const exportCount = [...bytes.matchAll(/^export /gm)].length;
  expect(exportCount).toBe(EXPORTED.length);
});

it("the runner declares no moved helper and imports the four from wasm-module-bytes", () => {
  for (const name of [...EXPORTED, ...PRIVATE]) {
    const found = declarations(runner, name);
    expect(found.exported + found.plain, `${name} in wasm-module-runner.ts`).toBe(0);
  }
  const lines = imports(runner, "./wasm-module-bytes.js");
  expect(lines).toHaveLength(1);
  expect([...(lines[0] ?? [])].sort()).toEqual([...EXPORTED].sort());
  expect(runner).toMatch(
    /\/\*\* Default for `maxBytes` when the caller omits it\. Not exported\. \*\/\nconst DEFAULT_MAX_BYTES\b/,
  );
});

it("the baseline has no size:ts row for the runner", () => {
  const text = readFileSync(path.join(repoRoot, "architecture/baseline.json"), "utf8");
  const rows = text
    .split("\n")
    .filter(
      (line) =>
        line.includes('"rule":"size:ts"') &&
        line.includes('"file":"packages/core/src/engine/wasm-module-runner.ts"'),
    );
  expect(rows).toEqual([]);
});
