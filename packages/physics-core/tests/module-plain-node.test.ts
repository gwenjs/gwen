import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const entry = path.join(pkgRoot, "dist", "module", "index.js");

describe("built module entry", () => {
  // Needs `pnpm build` (CI builds before it tests). A missing build FAILS here: it never skips.
  it("built module entry loads in plain node with one value", () => {
    expect(existsSync(entry), `${entry} is missing: run pnpm build first`).toBe(true);
    // A native `node` child: vitest's own resolver aliases `#gwen/*`, plain node does not.
    const script = `const m = await import(${JSON.stringify(pathToFileURL(entry).href)});
process.stdout.write(JSON.stringify(Object.keys(m)));`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      encoding: "utf8",
    });
    expect(JSON.parse(out)).toEqual(["definePhysicsModule"]);
  });
});
