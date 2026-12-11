import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(pkgRoot, "dist");

function listDts(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listDts(full));
    else if (entry.name.endsWith(".d.ts")) files.push(full);
  }
  return files;
}

describe("shipped declarations", () => {
  // Needs `pnpm build` (CI builds before it tests). A missing build FAILS here: it never skips.
  it("name no #gwen specifier in dist d.ts files", () => {
    expect(existsSync(dist), `${dist} is missing: run pnpm build first`).toBe(true);
    const hits: string[] = [];
    for (const file of listDts(dist)) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (line.includes("#gwen/")) hits.push(`${path.relative(pkgRoot, file)}:${index + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
