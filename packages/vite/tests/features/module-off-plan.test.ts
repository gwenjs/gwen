// planFeatures — a module declaration with `off: true` fixes its feature to false, as
// `features.X: false` of the config would. The error names the module and never tells to set the
// feature to true: the way out is the module option, or the use.
import { describe, expect, it } from "vitest";
import { planFeatures, resolveFeatures } from "../../src/features/flags.js";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import { requiredFeature } from "./module-rules-data.js";

/** The error `run` throws, or undefined. */
function failureOf(run: () => unknown): unknown {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : "");
const hintOf = (error: unknown): string =>
  typeof error === "object" && error !== null && "hint" in error ? String(error.hint) : "";

/** What `GwenApp.features.list()` gives for a module that turns `name` off. */
const off = (name: string, module: string, flag?: string): ModuleFeatureInput => ({
  name,
  module,
  required: false,
  ...(flag === undefined ? {} : { flag }),
  off: true,
  uses: [],
  with: [],
  packages: [],
});

const MENUS_OFF = off("sceneStack", "@acme/menus");

describe("planFeatures — module off", () => {
  it("module off fixes false", () => {
    const fixed = planFeatures({}, {}, [MENUS_OFF]).fixed.get("sceneStack");
    expect(fixed?.on).toBe(false);
    expect(fixed?.why).toContain('"@acme/menus"');
    // A feature the module owns, with a flag, is fixed false too.
    const owned = planFeatures({}, {}, [off("audioTimeScale", "@gwenjs/audio", "__GWEN_AUDIO__")]);
    expect(owned.fixed.get("audioTimeScale")?.on).toBe(false);
    expect(owned.table.some((entry) => entry.name === "audioTimeScale")).toBe(true);
  });

  it("off without flag fixes an engine feature", () => {
    const plan = planFeatures({}, {}, [off("sceneHistory", "@acme/flat")]);
    expect(plan.fixed.get("sceneHistory")?.on).toBe(false);
    expect(plan.table.filter((entry) => entry.name === "sceneHistory")).toHaveLength(1);
  });

  it("features true against module off fails", () => {
    const failure = failureOf(() => planFeatures({ sceneStack: true }, {}, [MENUS_OFF]));
    expect(failure).toMatchObject({ code: "VITE:FEATURE_OFF" });
    expect(messageOf(failure)).toContain('"@acme/menus"');
    expect(messageOf(failure)).toContain("features.sceneStack is true in the config");
    expect(hintOf(failure)).not.toContain("to true");
    expect(hintOf(failure)).toContain("module option");
  });

  it("features false against module off is no error", () => {
    const plan = planFeatures({ sceneStack: false }, {}, [MENUS_OFF]);
    expect(plan.fixed.get("sceneStack")?.on).toBe(false);
    // Setting the key to true would fail against the module: a use points at the module option.
    const use = {
      feature: "sceneStack",
      what: "`overlay`",
      file: "menu.js",
      line: 2,
      doubt: false,
    };
    const failure = failureOf(() => resolveFeatures(plan, [use]));
    expect(failure).toMatchObject({ code: "VITE:FEATURE_OFF" });
    expect(messageOf(failure)).toContain('"@acme/menus"');
    expect(hintOf(failure)).toContain("module option");
    expect(hintOf(failure)).not.toContain("to true");
  });

  it("module off against a needing module names both", () => {
    // `off` is checked before `required`, whatever the module order.
    for (const modules of [
      [MENUS_OFF, requiredFeature("sceneStack", "@acme/hud")],
      [requiredFeature("sceneStack", "@acme/hud"), MENUS_OFF],
    ]) {
      const failure = failureOf(() => planFeatures({}, {}, modules));
      expect(failure).toMatchObject({ code: "VITE:FEATURE_OFF" });
      expect(messageOf(failure)).toContain('"@acme/hud"');
      expect(messageOf(failure)).toContain('"@acme/menus"');
      expect(hintOf(failure)).not.toContain("to true");
      expect(hintOf(failure)).toContain("module option");
    }
  });
});
