// The check of `topLevel` on a `call` + `option` rule. Bad rules reach GwenApp through
// tests/support/bad-input.js, as a JS module author may write them.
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

const MODULE = "@demo/viewer";
const RULE = { call: "useViewer", from: MODULE, option: "clock" };

/** Sets up one module that declares `rule`. Gives its listed rules, or the thrown error. */
async function setupRule(rule: unknown): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-top-level-rule-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gwen.config.ts"), `export default { localModulesDir: false };\n`);
  const app = new GwenApp();
  const config = await resolveGwenConfig(dir);
  config.modules.push(
    defineGwenModule(
      moduleWithFeaturesUnchecked(MODULE, [
        { name: "viewClock", flag: "__GWEN_VIEW_CLOCK__", uses: [rule] },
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

describe("module features: a topLevel rule", () => {
  it("a topLevel other than true is a config error", async () => {
    for (const rule of [
      { ...RULE, topLevel: true },
      { ...RULE, topLevel: undefined },
    ]) {
      expect(await setupRule(rule)).toStrictEqual([rule]);
    }

    for (const topLevel of [false, "yes", 1, null]) {
      const error = await setupRule({ ...RULE, topLevel });
      expect(error).toBeInstanceOf(GwenAppConfigError);
      if (!(error instanceof GwenAppConfigError)) return;
      expect(error.code).toBe("APP:CONFIG_INVALID");
      expect(error.issues).toHaveLength(1);
      expect(error.issues[0]?.path).toBe(`${MODULE}.features.viewClock`);
      expect(error.issues[0]?.expected).toMatch(/^uses: an array of \{ import, from \}/);
    }
  });
});
