import { describe, expect, it } from "vitest";
import { definesOf, planFeatures, resolveFeatures } from "../../src/features/flags.js";
import type { FeatureUse } from "../../src/features/names.js";

function use(feature: string): FeatureUse {
  return { feature, what: `a use of ${feature}`, file: "src/game.ts", line: 3, doubt: false };
}

describe("resolveFeatures", () => {
  it("empty config and no use: scanned features are off, holds are on", () => {
    const values = resolveFeatures(planFeatures(), []);
    for (const name of [
      "scenes",
      "sceneStack",
      "sceneKeepAlive",
      "sceneGuards",
      "scenePreload",
      "sceneHistory",
    ]) {
      expect(values.get(name), name).toBe(false);
    }
    expect(values.get("simulationHold")).toBe(true);
    expect(values.get("hiddenHold")).toBe(true);
  });

  it("uses undefined: only hiddenHold and simulationHold exist", () => {
    const values = resolveFeatures(planFeatures(), undefined);
    expect(values).toEqual(
      new Map([
        ["hiddenHold", true],
        ["simulationHold", true],
      ]),
    );
  });

  it("one scene use turns scenes and simulationHold on, no other scene feature", () => {
    const plan = planFeatures();
    const once = resolveFeatures(plan, [use("sceneKeepAlive")]);
    expect(once.get("sceneKeepAlive")).toBe(true);
    expect(once.get("scenes")).toBe(true);
    expect(once.get("simulationHold")).toBe(true);
    expect(once.get("sceneStack")).toBe(false);
    const twice = resolveFeatures(plan, [use("sceneKeepAlive"), use("sceneKeepAlive")]);
    expect(twice).toEqual(once);
  });

  it("hiddenHold false and no use: simulationHold is false", () => {
    const values = resolveFeatures(planFeatures({ hiddenHold: false }), []);
    expect(values.get("hiddenHold")).toBe(false);
    expect(values.get("simulationHold")).toBe(false);
  });

  it("config true with no use gives true: the config wins over the scan", () => {
    const plan = planFeatures({ sceneHistory: true });
    const values = resolveFeatures(plan, []);
    expect(values.get("sceneHistory")).toBe(true);
    expect(definesOf(plan, values)["__GWEN_SCENE_HISTORY__"]).toBe("true");
  });

  it("config false and a use: the value stays false, no throw", () => {
    const values = resolveFeatures(planFeatures({ sceneKeepAlive: false }), [
      use("sceneKeepAlive"),
    ]);
    expect(values.get("sceneKeepAlive")).toBe(false);
    expect(values.get("scenes")).toBe(false);
  });

  it("config false on a with target stays false, no throw", () => {
    const hold = resolveFeatures(planFeatures({ simulationHold: false }), []);
    expect(hold.get("simulationHold")).toBe(false);
    expect(hold.get("hiddenHold")).toBe(true);
    const scenes = resolveFeatures(planFeatures({ scenes: false }), [use("sceneGuards")]);
    expect(scenes.get("scenes")).toBe(false);
    expect(scenes.get("sceneGuards")).toBe(true);
  });
});
