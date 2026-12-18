// gwen:features — scan: a module of `@gwenjs/core` reads its own navigator and turns nothing on.
import { describe, expect, it } from "vitest";
import { featureUsesIn } from "../../src/features/scan.js";

/** What `useScenes` of `@gwenjs/core` does: it reads the navigator service. */
const OWN = `export function useScenes(engine) { return engine.inject("scenes"); }`;

/** The features the scan finds in `OWN`, sorted, for a module of the package `owner`. */
const featuresOf = (owner: string | undefined): string[] =>
  featureUsesIn(OWN, "src/use-scenes.ts", [], owner)
    .map((use) => use.feature)
    .sort();

describe("gwen:features scan — modules of @gwenjs/core", () => {
  it("a module owned by @gwenjs/core holds no scene use and one without owner does", () => {
    expect({
      core: featuresOf("@gwenjs/core"),
      other: featuresOf("some-plugin"),
      game: featuresOf(undefined),
    }).toEqual({
      core: [],
      other: ["sceneHistory", "sceneNavigation"],
      game: ["sceneHistory", "sceneNavigation"],
    });
  });
});
