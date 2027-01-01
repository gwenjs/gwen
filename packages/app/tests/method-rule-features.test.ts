// The check of a `method` rule: a method and its option, and no key of another rule. Bad rules
// reach GwenApp through tests/support/bad-input.js, as a JS module author may write them.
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
const SHAKE = { method: "shake", option: "clock" };

/** Sets up one module that declares `rule`. Gives its listed rules, or the thrown error. */
async function setupRule(rule: unknown): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-method-rule-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gwen.config.ts"), `export default { localModulesDir: false };\n`);
  const app = new GwenApp();
  const config = await resolveGwenConfig(dir);
  config.modules.push(
    defineGwenModule(
      moduleWithFeaturesUnchecked(MODULE, [
        { name: "cameraRealClock", flag: "__GWEN_CAMERA_REAL_CLOCK__", uses: [rule] },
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

describe("module features: a method rule", () => {
  it("a method rule is checked", async () => {
    const good = [
      SHAKE,
      { ...SHAKE, value: "real", argument: 0, topLevel: true, what: 'clock: "real"' },
      { ...SHAKE, value: 2, argument: 3 },
      { ...SHAKE, value: false },
    ];
    for (const rule of good) expect(await setupRule(rule)).toStrictEqual([rule]);

    const bad = [
      { method: "shake" },
      { ...SHAKE, method: "" },
      { ...SHAKE, method: 5 },
      { ...SHAKE, method: undefined },
      { ...SHAKE, option: "" },
      { ...SHAKE, option: 5 },
      { ...SHAKE, from: MODULE },
      { ...SHAKE, import: "useViewer" },
      { ...SHAKE, call: "useViewer", from: MODULE },
      { ...SHAKE, service: "viewer" },
      { ...SHAKE, doubt: true },
      { ...SHAKE, topLevel: false },
      { ...SHAKE, argument: -1 },
      { ...SHAKE, argument: 0.5 },
      { ...SHAKE, argument: "1" },
      { ...SHAKE, value: null },
      { ...SHAKE, value: { clock: "real" } },
    ];
    for (const rule of bad) {
      const error = await setupRule(rule);
      expect(error, JSON.stringify(rule)).toBeInstanceOf(GwenAppConfigError);
      if (!(error instanceof GwenAppConfigError)) return;
      expect(error.code).toBe("APP:CONFIG_INVALID");
      expect(error.issues).toHaveLength(1);
      expect(error.issues[0]?.path).toBe(`${MODULE}.features.cameraRealClock`);
      expect(error.issues[0]?.expected).toContain("{ method, option }");
    }
  });
});
