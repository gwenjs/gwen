/**
 * `bindings.rs` was split into a `bindings/` directory: a `bindings.rs:<line>` cite points at nothing.
 * Cite the function name instead. The three tests that spell the old cite on purpose, to forbid it, are skipped.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const GUARDS = new Set([
  "packages/docs-check/tests/docs-engine-entity-cites.test.ts",
  "packages/docs-check/tests/no-bindings-line-cites.test.ts",
  "packages/docs-check/tests/wasm-export-docs-engine-core.test.ts",
]);
const BINARY = /\.(wasm|png|jpe?g|gif|webp|ico|woff2?|ttf|node|gz|zip)$/;
const CITE = /bindings\.rs:\d+/g;

function trackedFiles(): string[] {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const listing = execFileSync("git", ["ls-files", "-z"], {
    cwd: repoRoot,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return listing.split("\0").filter((file) => file !== "");
}

describe("bindings.rs line cites", () => {
  it("no file cites bindings.rs lines", () => {
    const found: string[] = [];
    for (const file of trackedFiles()) {
      if (GUARDS.has(file) || BINARY.test(file)) continue;
      let text: string;
      try {
        text = readFileSync(path.join(repoRoot, file), "utf8");
      } catch {
        continue;
      }
      for (const cite of text.match(CITE) ?? []) found.push(`${file}: ${cite}`);
    }
    expect(found).toEqual([]);
  });
});
