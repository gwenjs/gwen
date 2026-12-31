// `optimizer` of gwen.config.ts: a checked key. The file is read and `GwenApp.setupModules` runs on it.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { resolveGwenConfig } from "../src/config.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Loads `gwen.config.ts` with this object and runs `setupModules`. Gives the thrown error, if any. */
async function setupWith(config: string): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-optimizer-config-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gwen.config.ts"), `export default ${config};\n`);
  try {
    await new GwenApp().setupModules(await resolveGwenConfig(dir), { root: dir });
    return undefined;
  } catch (error) {
    return error;
  }
}

/** The code and the issues of `error`, one `[path, expected, received]` each, sorted by path. */
function found(error: unknown) {
  if (!(error instanceof GwenAppConfigError)) return { code: String(error), issues: [] };
  const issues = error.issues
    .map(({ path, expected, received }) => [path, expected, received])
    .sort(([a = ""], [b = ""]) => a.localeCompare(b));
  for (const [path] of issues) expect(error.message).toContain(`"${path}"`);
  return { code: error.code, issues };
}

const SHAPE = "true, false or { debug?: boolean }";

describe("gwen.config optimizer", () => {
  it("each wrong optimizer value", async () => {
    const wrong = [
      ['"off"', ["optimizer", SHAPE, '"off"']],
      ["0", ["optimizer", SHAPE, "0"]],
      ["null", ["optimizer", SHAPE, "null"]],
      ["[]", ["optimizer", SHAPE, "[]"]],
      ['{ debug: "yes" }', ["optimizer.debug", "a boolean", '"yes"']],
      ["{ debugg: true }", ["optimizer.debugg", "a known key: debug", "true"]],
    ] as const;

    for (const [value, issue] of wrong) {
      expect(found(await setupWith(`{ optimizer: ${value} }`)), value).toEqual({
        code: "APP:CONFIG_INVALID",
        issues: [issue],
      });
    }
  });

  it("wrong values are listed together", async () => {
    const error = await setupWith('{ optimizer: { debug: "yes", debugg: true }, nope: 1 }');

    expect(found(error)).toEqual({
      code: "APP:CONFIG_INVALID",
      issues: [
        ["nope", "a known top-level key", "1"],
        ["optimizer.debug", "a boolean", '"yes"'],
        ["optimizer.debugg", "a known key: debug", "true"],
      ],
    });
  });

  it("valid optimizer values pass", async () => {
    for (const value of ["undefined", "true", "false", "{}", "{ debug: false }"]) {
      expect(await setupWith(`{ optimizer: ${value} }`), value).toBeUndefined();
    }
  });
});
