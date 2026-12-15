/**
 * Every tracked file of physics2d and physics-core is typed code: no reflective access by name.
 * One test scans both packages, so a hit in a test file of physics-core is seen too.
 * The banned word is built from two pieces so this file does not hold it.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const BANNED = new RegExp(["Ref", "lect"].join(""), "g");
const BINARY = /\.(wasm|png|jpe?g|gif|webp|ico|woff2?|ttf|node|gz|zip)$/;

/** One scanned package: its directory name and the least tracked files it must hold. */
const PACKAGES = [
  { name: "physics2d", floor: 200 },
  { name: "physics-core", floor: 40 },
] as const;

function trackedFiles(root: string): string[] {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const listing = execFileSync("git", ["ls-files", "-z", "--", "."], {
    cwd: root,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return listing.split("\0").filter((file) => file !== "");
}

describe("tracked physics2d files", () => {
  it("tracked physics2d files hold no reflective access", () => {
    const found: string[] = [];
    for (const { name, floor } of PACKAGES) {
      const root = path.resolve(here, "..", "..", name);
      const files = trackedFiles(root);
      expect(files.length, `${name} tracked files`).toBeGreaterThan(floor);
      for (const file of files) {
        if (BINARY.test(file)) continue;
        let text: string;
        try {
          text = readFileSync(path.join(root, file), "utf8");
        } catch {
          continue;
        }
        text.split("\n").forEach((line, index) => {
          if (line.match(BANNED) !== null) found.push(`${name}/${file}:${index + 1}`);
        });
      }
    }
    expect(found).toEqual([]);
  });
});
