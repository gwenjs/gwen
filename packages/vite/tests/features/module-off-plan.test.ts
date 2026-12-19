// planFeatures — `off: true` of a module declaration fixes its feature to false, as
// `features.X: false` would. The error names the module; its hint never says to set X to true.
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

/** The entry `GwenApp.features.list()` gives for a module that turns `name` off. */
const off = (name: string, module: string): ModuleFeatureInput => ({
  ...requiredFeature(name, module),
  required: false,
  off: true,
});
const MENUS_OFF = off("sceneStack", "@acme/menus");

/** The way out names the module option, never `features.X` set to true. */
function expectModuleHint(failure: unknown): void {
  expect(failure).toMatchObject({ code: "VITE:FEATURE_OFF" });
  expect(hintOf(failure)).toContain("module option");
  expect(hintOf(failure)).not.toContain("to true");
}

describe("planFeatures — module off", () => {
  it("module off fixes false", () => {
    const fixed = planFeatures({}, {}, [MENUS_OFF]).fixed.get("sceneStack");
    expect(fixed?.on).toBe(false);
    expect(fixed?.why).toContain('"@acme/menus"');
  });

  it("off without flag fixes an engine feature", () => {
    const plan = planFeatures({}, {}, [off("sceneHistory", "@acme/flat")]);
    expect(plan.fixed.get("sceneHistory")?.on).toBe(false);
  });

  it("features true against module off fails", () => {
    const failure = failureOf(() => planFeatures({ sceneStack: true }, {}, [MENUS_OFF]));
    expect(messageOf(failure)).toContain("features.sceneStack is true in the config");
    expect(messageOf(failure)).toContain('"@acme/menus"');
    expectModuleHint(failure);
  });

  it("features false against module off is no error", () => {
    const plan = planFeatures({ sceneStack: false }, {}, [MENUS_OFF]);
    expect(plan.fixed.get("sceneStack")?.on).toBe(false);
    // Setting the key to true would fail against the module: a use points at its option.
    const use = {
      feature: "sceneStack",
      what: "`overlay`",
      file: "menu.js",
      line: 2,
      doubt: false,
    };
    const failure = failureOf(() => resolveFeatures(plan, [use]));
    expect(messageOf(failure)).toContain('"@acme/menus"');
    expectModuleHint(failure);
  });

  it("off against a needing module names both", () => {
    // `off` is checked before `required`, whatever the module order.
    const needing = requiredFeature("sceneStack", "@acme/hud");
    for (const modules of [
      [MENUS_OFF, needing],
      [needing, MENUS_OFF],
    ]) {
      const failure = failureOf(() => planFeatures({}, {}, modules));
      expect(messageOf(failure)).toContain('"@acme/hud"');
      expect(messageOf(failure)).toContain('"@acme/menus"');
      expectModuleHint(failure);
    }
  });
});
