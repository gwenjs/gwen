// gwen:features — scan: a module of the engine packages reads its own navigator and turns nothing on.
import { describe, expect, it } from "vitest";
import { featureUsesIn } from "../../src/features/scan.js";

/** What `useScenes` of `@gwenjs/core` does: it reads the navigator service. */
const OWN = `export function useScenes(engine) { return engine.inject("scenes"); }`;

/** The features the scan finds in `OWN`, sorted, for a module of the package `owner`. */
const featuresOf = (owner: string | undefined): string[] =>
  featureUsesIn(OWN, "src/use-scenes.ts", [], owner)
    .map((use) => use.feature)
    .sort();

/** What `watchService` of `@gwenjs/kit` does: it reads a service by a key the scan cannot read. */
const KIT = `export function watchService(engine, key) { return engine.tryInject(key); }`;

/** The `feature:doubt` pairs the scan finds in `KIT`, sorted, for a module of the package `owner`. */
const kitOf = (owner: string | undefined): string[] =>
  featureUsesIn(KIT, "src/watch-service.ts", [], owner)
    .map((use) => `${use.feature}:${use.doubt ? "doubt" : "sure"}`)
    .sort();

describe("gwen:features scan — modules of the engine packages", () => {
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

  it("a module owned by @gwenjs/kit holds no doubt and one without owner does", () => {
    expect({ kit: kitOf("@gwenjs/kit"), game: kitOf(undefined) }).toEqual({
      kit: [],
      game: ["sceneHistory:doubt", "sceneNavigation:doubt"],
    });
  });

  it("a game that calls watchService of @gwenjs/kit on scenes keeps sceneNavigation on", () => {
    const watch = (call: string): string[] =>
      featureUsesIn(`import { watchService } from "@gwenjs/kit";\n${call}`, "src/game.ts")
        .map((use) => `${use.feature}:${use.doubt ? "doubt" : "sure"}`)
        .sort();

    // The navigator goes to the callback: `sceneNavigation` is a use, `sceneHistory` a doubt.
    expect({
      scenes: watch(`watchService("scenes", (navigator) => navigator?.push("Shop"));`),
      unreadable: watch(`export const stop = (key) => watchService(key, () => {});`),
      other: watch(`watchService("input", () => {});`),
    }).toEqual({
      scenes: ["sceneHistory:doubt", "sceneNavigation:sure"],
      unreadable: ["sceneHistory:doubt", "sceneNavigation:doubt"],
      other: [],
    });
  });
});
