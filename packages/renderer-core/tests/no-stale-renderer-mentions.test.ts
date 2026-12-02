import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcRoot = path.join(pkgRoot, "src");
// Built from two parts so that this file does not name the archived repository itself.
const ARCHIVED = ["renderer", "webgl"].join("-");

/** Every `*.ts` file of `src`, except declaration files, as a path relative to the package. */
function sourceFiles(): string[] {
  return readdirSync(srcRoot, { recursive: true, encoding: "utf8" })
    .filter((rel) => rel.endsWith(".ts") && !rel.endsWith(".d.ts"))
    .map((rel) => path.join("src", rel))
    .sort();
}

describe("renderer-core sources", () => {
  it("no source file under src names the archived renderer repository", () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(0);

    const hits: string[] = [];
    for (const rel of files) {
      const lines = readFileSync(path.join(pkgRoot, rel), "utf8").split("\n");
      lines.forEach((line, index) => {
        if (line.toLowerCase().includes(ARCHIVED)) hits.push(`${rel}:${index + 1}`);
      });
    }

    expect(hits).toEqual([]);
  });
});
