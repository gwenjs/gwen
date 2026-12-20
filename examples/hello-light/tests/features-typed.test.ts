import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const exampleDir = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(exampleDir, "../..");
const tscBin = path.join(repoRoot, "node_modules/typescript/bin/tsc");
const typoDir = path.join(exampleDir, ".gwen/typo-check");

describe("hello-light features opt-out", () => {
  it("a mistyped features key fails tsc and names hiddenHld", () => {
    // The copy comes from the real config, so it holds `defineConfig` exactly when the example does.
    const source = readFileSync(path.join(exampleDir, "gwen.config.ts"), "utf8");
    const typo = source.replace("hiddenHold", "hiddenHld");
    expect(typo).toContain("hiddenHld");
    expect(typo).not.toContain("hiddenHold");

    rmSync(typoDir, { recursive: true, force: true });
    mkdirSync(typoDir, { recursive: true });
    try {
      writeFileSync(path.join(typoDir, "gwen.config.ts"), typo);
      writeFileSync(
        path.join(typoDir, "tsconfig.json"),
        JSON.stringify({
          extends: "../../tsconfig.json",
          include: ["../types"],
          files: ["./gwen.config.ts"],
        }),
      );
      const run = spawnSync(
        process.execPath,
        [tscBin, "--noEmit", "-p", path.join(typoDir, "tsconfig.json")],
        { encoding: "utf8" },
      );
      expect(run.status).not.toBe(0);
      expect(run.stdout).toContain("hiddenHld");
    } finally {
      rmSync(typoDir, { recursive: true, force: true });
    }
  });
});
