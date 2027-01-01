/** No page names `useRigidBody` or `useCollider`, which `@gwenjs/physics2d` no longer has. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const README = "packages/physics2d/README.md";
const REMOVED = /\b(useRigidBody|useCollider)\b/;

const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

/** The tracked pages of the site, and the README of the package. */
function pages(): string[] {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const listing = execFileSync("git", ["ls-files", "-z", "--", "docs", README], {
    cwd: repoRoot,
    env,
    encoding: "utf8",
  });
  return listing.split("\0").filter((file) => file !== "");
}

it("no page and no README names them", () => {
  const files = pages();
  // An empty or misplaced listing would have no offender.
  expect(files).toEqual(
    expect.arrayContaining([README, "docs/api/physics2d.md", "docs/fr/api/physics2d.md"]),
  );
  expect(read(README)).toContain("usePhysics2D");
  expect(files.filter((file) => REMOVED.test(read(file)))).toEqual([]);
});

it("the auto-import example of schema names a composable that stays", () => {
  const example = /gwen\.addAutoImports\(\[\n([\s\S]*?)\n\s*\*\s*\]\)/.exec(
    read("packages/schema/src/module.ts"),
  );
  const entries = example?.[1]?.split("\n").map((line) => line.replace(/^\s*\*\s*/, ""));
  expect(entries).toEqual([
    "{ name: 'usePhysics2D', from: '@gwenjs/physics2d' },",
    "{ name: 'useBoxCollider', from: '@gwenjs/physics2d', as: 'useBox' },",
  ]);
});
