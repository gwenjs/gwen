// A module's `features` may be a function of its resolved options, and a declaration may carry
// `off: true`. GwenApp calls the function once per module run and keeps one list per app.
// The function reaches the public API as a JS module author writes it: through
// tests/support/bad-input.js, which takes any `features` value.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { GwenModule } from "@gwenjs/kit/module";
import type { GwenConfigIssue } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { resolveGwenConfig } from "../src/config.js";
import { moduleWithFeaturesUnchecked } from "./support/bad-input.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

const FLAG = "__GWEN_OPT_FEATURE__";
const RULE = { import: "use", from: "@acme/opt" };

/** A module with the config key `opt` and the default options `{ o: true, n: 1 }`. */
function optModule(features: unknown): GwenModule {
  const base = moduleWithFeaturesUnchecked("@acme/opt", features);
  return { ...base, meta: { name: "@acme/opt", configKey: "opt" }, defaults: { o: true, n: 1 } };
}

/** Writes `gwen.config.ts` with `extra`, runs `setupModules` of `app` with `mod`. Gives the error. */
async function setupOn(app: GwenApp, mod: GwenModule, extra = ""): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-module-feature-options-"));
  dirs.push(dir);
  writeFileSync(
    join(dir, "gwen.config.ts"),
    `export default { modules: ${JSON.stringify([mod.meta.name])}, localModulesDir: false, ${extra} };\n`,
  );
  try {
    await app.setupModules(await resolveGwenConfig(dir), async (name) => {
      if (name !== mod.meta.name) throw new Error(`[test] unknown module ${name}`);
      return mod;
    });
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

    // A section: the user's values over the defaults. Both passes of the plan share one call.
    const withSection = new GwenApp();
    expect(await setupOn(withSection, mod, "opt: { o: false }")).toBeUndefined();
    expect(seen).toStrictEqual([{ o: false, n: 1 }]);
    expect(withSection.features.list().map((entry) => entry.name)).toStrictEqual(["optFeature"]);

    // No section: the defaults alone.
    seen.length = 0;
    expect(await setupOn(new GwenApp(), mod)).toBeUndefined();
    expect(seen).toStrictEqual([{ o: true, n: 1 }]);
  });

  it("two apps keep two lists", async () => {
    const mod = optModule((options: { o: boolean }) => [
      { name: "optFeature", flag: FLAG, uses: options.o ? [RULE] : [] },
    ]);
    const first = new GwenApp();
    const second = new GwenApp();
    expect(await setupOn(first, mod, "opt: { o: true }")).toBeUndefined();
    expect(await setupOn(second, mod, "opt: { o: false }")).toBeUndefined();
    expect(first.features.list().map((entry) => entry.uses)).toStrictEqual([[RULE]]);
    expect(second.features.list().map((entry) => entry.uses)).toStrictEqual([[]]);
  });

  it("off not true gives a config issue", async () => {
    for (const off of [false, "yes", 1, null]) {
      const mod = optModule([{ name: "sceneStack", off }]);
      const issues = issuesOf(await setupOn(new GwenApp(), mod));
      expect(issues).toHaveLength(1);
      expect(issues[0]?.path).toBe("@acme/opt.features.sceneStack");
      expect(issues[0]?.owner).toBe("@acme/opt");
      expect(issues[0]?.expected).toContain("off: true");
    }
  });

  it("throwing or non-array function gives a config issue", async () => {
    const throwing = optModule(() => {
      throw new Error("boom");
    });
    const thrown = issuesOf(await setupOn(new GwenApp(), throwing));
    expect(thrown).toHaveLength(1);
    expect(thrown[0]?.path).toBe("@acme/opt.features");
    expect(thrown[0]?.owner).toBe("@acme/opt");
    expect(thrown[0]?.received).toContain("boom");

    const notArray = optModule(() => "sceneStack");
    const returned = issuesOf(await setupOn(new GwenApp(), notArray));
    expect(returned).toHaveLength(1);
    expect(returned[0]?.path).toBe("@acme/opt.features");
    expect(returned[0]?.owner).toBe("@acme/opt");
    expect(returned[0]?.received).toContain("sceneStack");
  });
});
