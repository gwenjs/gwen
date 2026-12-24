// A module's `features` may be a function of its resolved options, and a declaration may carry
// `off: true`. The function reaches the public API as a JS author writes it (bad-input.js).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import type { AnyGwenModule } from "@gwenjs/kit/module";
import type { GwenConfigIssue } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import type { GwenModuleEntry } from "../src/types.js";
import { resolveGwenConfig } from "../src/config.js";
import { moduleWithFeaturesUnchecked } from "./support/bad-input.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const FLAG = "__GWEN_OPT_FEATURE__";
const RULE = { import: "use", from: "@acme/opt" };

/** A module with the config key `opt` and the default options `{ o: true, n: 1 }`. */
function optModule(features: unknown) {
  const base: AnyGwenModule = moduleWithFeaturesUnchecked("@acme/opt", features);
  return defineGwenModule<{ o: boolean; n: number }>({
    ...base,
    meta: { name: "@acme/opt", configKey: "opt" },
    defaults: { o: true, n: 1 },
  });
}

/** Sets `app` up with the module `entry`, listed as a value. Gives the error, if any. */
/** The default modules that declare a feature. */
const DEFAULTS = ["@gwenjs/core:tween", "@gwenjs/renderer-core"];

/** The list of `app.features`, without the entries of the default modules. */
const listOf = (app: GwenApp) =>
  app.features.list().filter((entry) => !DEFAULTS.includes(entry.module));

async function setupOn(app: GwenApp, entry: GwenModuleEntry): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-module-feature-options-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gwen.config.ts"), "export default { localModulesDir: false };\n");
  try {
    const config = await resolveGwenConfig(dir);
    config.modules.push(entry);
    await app.setupModules(config);
    return undefined;
  } catch (error) {
    return error;
  }
}

function issuesOf(error: unknown): readonly GwenConfigIssue[] {
  expect(error).toBeInstanceOf(GwenAppConfigError);
  if (!(error instanceof GwenAppConfigError)) return [];
  expect(error.code).toBe("APP:CONFIG_INVALID");
  return error.issues;
}

describe("module features as a function of the options", () => {
  it("function form called once with resolved options", async () => {
    const seen: unknown[] = [];
    const mod = optModule((options: unknown) => {
      seen.push(options);
      return [{ name: "optFeature", flag: FLAG }];
    });
    // A call: its values over the defaults. Both passes share one call.
    const app = new GwenApp();
    expect(await setupOn(app, mod({ o: false }))).toBeUndefined();
    expect(seen).toStrictEqual([{ o: false, n: 1 }]);
    expect(listOf(app).map((entry) => entry.name)).toStrictEqual(["optFeature"]);
    // No options: the defaults alone.
    seen.length = 0;
    expect(await setupOn(new GwenApp(), mod)).toBeUndefined();
    expect(seen).toStrictEqual([{ o: true, n: 1 }]);
  });

  it("two apps keep two lists", async () => {
    const mod = optModule((options: { o: boolean }) => [
      { name: "optFeature", flag: FLAG, uses: options.o ? [RULE] : [] },
    ]);
    const [first, second] = [new GwenApp(), new GwenApp()];
    expect(await setupOn(first, mod({ o: true }))).toBeUndefined();
    expect(await setupOn(second, mod({ o: false }))).toBeUndefined();
    expect(listOf(first).map((entry) => entry.uses)).toStrictEqual([[RULE]]);
    expect(listOf(second).map((entry) => entry.uses)).toStrictEqual([[]]);
  });

  it("off not true gives a config issue", async () => {
    for (const off of [false, "yes"]) {
      const issues = issuesOf(
        await setupOn(new GwenApp(), optModule([{ name: "sceneStack", off }])),
      );
      expect(issues).toHaveLength(1);
      expect(issues[0]?.path).toBe("@acme/opt.features.sceneStack");
      expect(issues[0]?.owner).toBe("@acme/opt");
      expect(issues[0]?.expected).toContain("off: true");
    }
  });

  it("bad function gives a config issue", async () => {
    const throwing = () => {
      throw new Error("boom");
    };
    for (const [features, received] of [
      [throwing, "boom"],
      [() => "sceneStack", "sceneStack"],
    ] as const) {
      const issues = issuesOf(await setupOn(new GwenApp(), optModule(features)));
      expect(issues).toHaveLength(1);
      expect(issues[0]?.path).toBe("@acme/opt.features");
      expect(issues[0]?.owner).toBe("@acme/opt");
      expect(issues[0]?.received).toContain(received);
    }
  });
});
