/**
 * Every tracked file of this package is typed code: no reflective access by name.
 * The banned word is built from two pieces so this file does not hold it.
 * One-off scan: the guard line that follows replaces it.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BANNED = new RegExp(["Ref", "lect"].join(""), "g");
const BINARY = /\.(wasm|png|jpe?g|gif|webp|ico|woff2?|ttf|node|gz|zip)$/;

function trackedFiles(): string[] {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const listing = execFileSync("git", ["ls-files", "-z", "--", "."], {
    cwd: packageRoot,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return listing.split("\0").filter((file) => file !== "");
}

describe("tracked physics3d files", () => {
  it("tracked physics3d files hold no reflective access", () => {
    const files = trackedFiles();
    expect(files.length).toBeGreaterThan(100);
    const found: string[] = [];
    for (const file of files) {
      if (BINARY.test(file)) continue;
      let text: string;
      try {
        text = readFileSync(path.join(packageRoot, file), "utf8");
      } catch {
        continue;
      }
      text.split("\n").forEach((line, index) => {
        if (line.match(BANNED) !== null) found.push(`${file}:${index + 1}`);
      });
    }
    expect(found).toEqual([]);
  });
});
