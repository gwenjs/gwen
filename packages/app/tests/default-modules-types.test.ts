import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gwen-app-default-types-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("types of the default modules in a prepared project", () => {
  it("prepare writes a d.ts that type-imports each default module and the project tsconfig includes it", async () => {
    const app = new GwenApp();
    await app.setupModules(resolveLoadedConfig({}));
    await app.prepare(root);

    const file = join(root, ".gwen", "types", "default-modules.d.ts");
    expect(existsSync(file)).toBe(true);
    const text = readFileSync(file, "utf-8");
    expect(text).toContain('import type {} from "@gwenjs/core/tween/module";');
    expect(text).toContain('import type {} from "@gwenjs/renderer-core/module";');

    const tsconfig: unknown = JSON.parse(
      readFileSync(join(root, ".gwen", "tsconfig.json"), "utf-8"),
    );
    const include: unknown =
      typeof tsconfig === "object" && tsconfig !== null && "include" in tsconfig
        ? tsconfig.include
        : [];
    expect(include).toContain("types/**/*.d.ts");
  });
});
