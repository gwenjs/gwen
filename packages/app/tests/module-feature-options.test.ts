// A module's `features` may be a function of its resolved options, and a declaration may carry
// `off: true`. The function reaches the public API as a JS author writes it (bad-input.js).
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
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const FLAG = "__GWEN_OPT_FEATURE__";
const RULE = { import: "use", from: "@acme/opt" };

/** A module with the config key `opt` and the default options `{ o: true, n: 1 }`. */
function optModule(features: unknown): GwenModule {
  const base = moduleWithFeaturesUnchecked("@acme/opt", features);
  return { ...base, meta: { name: "@acme/opt", configKey: "opt" }, defaults: { o: true, n: 1 } };
}

/** Sets `app` up with `mod` and the config `extra`. Gives the error, if any. */
async function setupOn(app: GwenApp, mod: GwenModule, extra = ""): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-module-feature-options-"));
  dirs.push(dir);
  const config = `modules: ${JSON.stringify([mod.meta.name])}, localModulesDir: false, ${extra}`;
  writeFileSync(join(dir, "gwen.config.ts"), `export default { ${config} };\n`);
  try {
    await app.setupModules(await resolveGwenConfig(dir), async () => mod);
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
    // A section: user values over the defaults. Both passes share one call.
    const app = new GwenApp();
    expect(await setupOn(app, mod, "opt: { o: false }")).toBeUndefined();
    expect(seen).toStrictEqual([{ o: false, n: 1 }]);
    expect(app.features.list().map((entry) => entry.name)).toStrictEqual(["optFeature"]);
    // No section: the defaults alone.
    seen.length = 0;
    expect(await setupOn(new GwenApp(), mod)).toBeUndefined();
    expect(seen).toStrictEqual([{ o: true, n: 1 }]);
  });

  it("two apps keep two lists", async () => {
    const mod = optModule((options: { o: boolean }) => [
      { name: "optFeature", flag: FLAG, uses: options.o ? [RULE] : [] },
    ]);
    const [first, second] = [new GwenApp(), new GwenApp()];
    expect(await setupOn(first, mod, "opt: { o: true }")).toBeUndefined();
    expect(await setupOn(second, mod, "opt: { o: false }")).toBeUndefined();
    expect(first.features.list().map((entry) => entry.uses)).toStrictEqual([[RULE]]);
    expect(second.features.list().map((entry) => entry.uses)).toStrictEqual([[]]);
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
