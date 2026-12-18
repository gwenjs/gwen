// gwen:features — scan: the scene navigator turns `sceneNavigation` on, `push` and `back` turn `sceneHistory` on.
import { describe, expect, it } from "vitest";
import { featureUsesIn } from "../../src/features/scan.js";

const SCENE = `import { defineScene, useScenes } from "@gwenjs/core/scene";\n`;

/** The `feature:doubt` pairs of the two scene flags this file follows, one per pair, sorted. */
const usesOf = (code: string): string[] => {
  const pairs = new Set<string>();
  for (const use of featureUsesIn(code, "src/x.ts")) {
    if (use.feature !== "sceneNavigation" && use.feature !== "sceneHistory") continue;
    pairs.add(`${use.feature}:${use.doubt ? "doubt" : "sure"}`);
  }
  return [...pairs].sort();
};

describe("gwen:features scan — sceneNavigation", () => {
  it("replace turns sceneNavigation on and not sceneHistory", () => {
    const chained = `${SCENE}export const go = () => useScenes().replace("Level");`;
    const named = `${SCENE}export const go = () => { const scenes = useScenes(); return scenes.replace("Level"); };`;
    const injected = `export const go = (engine) => engine.inject("scenes").close();`;

    expect({
      chained: usesOf(chained),
      named: usesOf(named),
      injected: usesOf(injected),
    }).toEqual({
      chained: ["sceneNavigation:sure"],
      named: ["sceneNavigation:sure"],
      injected: ["sceneNavigation:sure"],
    });
  });

  it("a navigator doubt turns sceneNavigation on and one defineScene does not", () => {
    const leaves = `${SCENE}export const scenes = useScenes();`;
    const unreadable = `import { useService } from "@gwenjs/core/system"; export const go = (key) => useService(key);`;
    const lone = `${SCENE}export const Main = defineScene("Main", () => {});`;

    expect({ leaves: usesOf(leaves), unreadable: usesOf(unreadable), lone: usesOf(lone) }).toEqual({
      leaves: ["sceneHistory:doubt", "sceneNavigation:doubt", "sceneNavigation:sure"],
      unreadable: ["sceneHistory:doubt", "sceneNavigation:doubt"],
      lone: [],
    });
  });
});
