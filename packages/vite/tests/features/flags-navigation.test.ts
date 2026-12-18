import { describe, expect, it } from "vitest";
import { planFeatures, resolveFeatures } from "../../src/features/flags.js";
import type { FeatureUse } from "../../src/features/names.js";

function use(feature: string): FeatureUse {
  return { feature, what: `a use of ${feature}`, file: "src/game.ts", line: 3, doubt: false };
}

describe("resolveFeatures — sceneNavigation", () => {
  it("sceneStack, sceneHistory or sceneKeepAlive on turns sceneNavigation on", () => {
    const plan = planFeatures();
    const navigation = (names: readonly string[]): boolean | undefined =>
      resolveFeatures(plan, names.map(use)).get("sceneNavigation");

    expect({
      none: navigation([]),
      stack: navigation(["sceneStack"]),
      history: navigation(["sceneHistory"]),
      keepAlive: navigation(["sceneKeepAlive"]),
    }).toEqual({ none: false, stack: true, history: true, keepAlive: true });
  });
});
