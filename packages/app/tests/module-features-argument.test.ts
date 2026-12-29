// The check of a `call` rule with no `option`: it needs `argument` and `value`. Bad rules reach
// GwenApp through tests/support/bad-input.js, as a JS module author may write them.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import { GwenApp } from "../src/app.js";
import { resolveGwenConfig } from "../src/config.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { moduleWithFeaturesUnchecked } from "./support/bad-input.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

const MODULE = "@gwenjs/assets";
const CALL = { call: "defineAsset", from: MODULE };

/** Sets up one module that declares `rule`. Gives its listed rules, or the thrown error. */
async function setupRule(rule: unknown): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-argument-rule-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gwen.config.ts"), `export default { localModulesDir: false };\n`);
  const app = new GwenApp();
  const config = await resolveGwenConfig(dir);
  config.modules.push(
    defineGwenModule(
      moduleWithFeaturesUnchecked(MODULE, [
        { name: "assetImage", flag: "__GWEN_ASSET_IMAGE__", uses: [rule] },
      ]),
    ),
  );
  try {
    await app.setupModules(config);
  } catch (error) {
    return error;
  }
  return app.features.list().find((entry) => entry.module === MODULE)?.uses;
}

describe("module features: a rule on one argument", () => {
  it("a call rule with no option needs argument and value", async () => {
    const good = [
      { ...CALL, argument: 0, value: "image" },
      { ...CALL, argument: 3, value: -1 },
      { ...CALL, argument: 1, value: false },
      // Beside an `option`, `argument` is not checked.
      { ...CALL, option: "kind", argument: -1 },
    ];
    for (const rule of good) expect(await setupRule(rule)).toStrictEqual([rule]);

    const bad = [
      { ...CALL },
      { ...CALL, argument: 0 },
      { ...CALL, value: "image" },
      { ...CALL, argument: -1, value: "image" },
      { ...CALL, argument: 0.5, value: "image" },
      { ...CALL, argument: "0", value: "image" },
      { ...CALL, argument: Number.NaN, value: "image" },
      { ...CALL, argument: 0, value: null },
      { ...CALL, argument: 0, value: { kind: "image" } },
      { ...CALL, argument: 0, value: "image", option: "" },
      { ...CALL, argument: 0, value: "image", option: undefined },
      { ...CALL, argument: 0, value: "image", option: 5 },
    ];
    for (const rule of bad) {
      const error = await setupRule(rule);
      expect(error).toBeInstanceOf(GwenAppConfigError);
      if (!(error instanceof GwenAppConfigError)) return;
      expect(error.code).toBe("APP:CONFIG_INVALID");
      expect(error.issues).toHaveLength(1);
      expect(error.issues[0]?.path).toBe(`${MODULE}.features.assetImage`);
      expect(error.issues[0]?.expected).toMatch(/^uses: an array of \{ import, from \}/);
      expect(error.issues[0]?.expected).toContain("{ call, from, option }");
      expect(error.issues[0]?.expected).toContain("{ call, from, argument, value }");
    }
  });
});
