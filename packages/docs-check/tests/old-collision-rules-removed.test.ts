/** No source of the physics packages or of the crate holds a rule of the one-table bits. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const ROOTS = [
  "packages/physics-core/src",
  "packages/physics2d/src",
  "packages/physics3d/src",
  "packages/physics3d/bench",
  "crates/gwen-core/src",
];

/** The names of the one-table rule, the AND test of its masks and its ticket. */
const OLD_RULES =
  /CollisionBits|checkTable|SECOND_COLLISION_TABLE|tableId|physicsTable|gwen\.physicsGroup|InteractionTestMode::And|#2047/;

/** The TypeScript and Rust files under `root`, from the repo. */
function sources(root: string): string[] {
  return readdirSync(path.join(repoRoot, root), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|rs)$/.test(file))
    .map((file) => `${root}/${file}`);
}

/** Each line of `file` that holds an old rule, as `file:line`. */
function oldRules(file: string): string[] {
  const lines = readFileSync(path.join(repoRoot, file), "utf8").split("\n");
  return lines.flatMap((line, at) => (OLD_RULES.test(line) ? [`${file}:${at + 1}`] : []));
}

describe("the one-table rule of the collision groups", () => {
  it("no source holds the old bit rules", () => {
    // The control: each root is read.
    expect(ROOTS.filter((root) => sources(root).length === 0)).toEqual([]);
    expect(ROOTS.flatMap(sources).flatMap(oldRules)).toEqual([]);
  });
});
