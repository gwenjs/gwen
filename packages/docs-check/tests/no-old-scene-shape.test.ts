/** @file The callable scene shape is gone: no source or doc names `SceneDefinition`, `SceneRegistry` or `_withSceneContext`. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
// This file spells the names on purpose, and so do the two tests that prove they are gone.
const OWN = new Set([
  "packages/docs-check/tests/no-old-scene-shape.test.ts",
  "packages/core/tests/types/define-scene-data.test-d.ts",
  "packages/core/tests/scene/define-scene-exports.test.ts",
]);
const BINARY = /\.(wasm|png|jpe?g|gif|webp|ico|woff2?|ttf|node|gz|zip)$/;
// `GwenSceneRegistry` is another type: `\b` does not split inside a word, so the lookbehind does.
const OLD = /SceneDefinition|(?<![A-Za-z])SceneRegistry\b|_withSceneContext/;
// The one-callback overwrite that the old context kept, named in comments.
const OVERWRITE = /one-callback/;

function trackedFiles(): string[] {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const listing = execFileSync("git", ["ls-files", "-z", "--", "packages", "docs"], {
    cwd: repoRoot,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return listing.split("\0").filter((file) => file !== "");
}

describe("the old scene shape", () => {
  it("no source or doc names the old scene shape", () => {
    const found: string[] = [];
    for (const file of trackedFiles()) {
      if (OWN.has(file) || BINARY.test(file)) continue;
      let text: string;
      try {
        text = readFileSync(path.join(repoRoot, file), "utf8");
      } catch {
        continue;
      }
      text.split(/\r?\n/).forEach((line, index) => {
        if (OLD.test(line) || OVERWRITE.test(line)) found.push(`${file}:${index + 1}`);
      });
    }
    expect(found).toEqual([]);
  });
});
