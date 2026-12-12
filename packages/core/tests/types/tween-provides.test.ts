/**
 * `GwenProvides["tween:manager"]` is declared by `tween/`, not by the engine layer, and the
 * public `.` entry alone still resolves it to `TweenManager`.
 *
 * The `tsc` run is slow: the `dev` project runs it. A temp config lists only the probe file,
 * whose single import is `src/index.ts`.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreDir = fileURLToPath(new URL("../../", import.meta.url));
const probe = join(coreDir, "tests", "fixtures", "tween-provides", "probe.ts");
const tscBin = createRequire(import.meta.url).resolve("typescript/bin/tsc");

function textOf(file: string): string {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

describe("tween:manager provides", () => {
  it("tween owns the tween:manager augmentation and the public entry alone resolves it", () => {
    const bus = textOf(join(coreDir, "src", "engine", "types", "error-bus.ts"));
    expect(bus).not.toContain("tween:manager");
    expect(bus).not.toMatch(/tween\//);
    const owner = textOf(join(coreDir, "src", "tween", "runtime", "tween-manager.ts"));
    expect(owner).toMatch(/declare module "@gwenjs\/schema"/);
    expect(owner).toContain('"tween:manager": TweenManager');

    const out = mkdtempSync(join(coreDir, "tests", "fixtures", "tween-provides", "out-"));
    try {
      const config = join(out, "tsconfig.json");
      writeFileSync(
        config,
        JSON.stringify({
          extends: join(coreDir, "tsconfig.json"),
          compilerOptions: {
            composite: false,
            declaration: false,
            declarationMap: false,
            sourceMap: false,
            noEmit: true,
            rootDir: join(coreDir, "..", ".."),
            lib: ["ES2022", "DOM", "esnext.disposable"],
            types: [],
          },
          files: [probe],
          include: [],
        }),
      );
      const run = spawnSync(process.execPath, [tscBin, "-p", config, "--pretty", "false"], {
        encoding: "utf8",
      });
      expect(run.stdout.trim()).toBe("");
      expect(run.status).toBe(0);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 180_000);
});
