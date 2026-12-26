/** The guide of the 3D character controller, EN and FR. */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const PAGES = [
  "docs/physics/character-controller.md",
  "docs/fr/physics/character-controller.md",
] as const;
const SIGNATURE =
  "useCharacterController(opts?: CharacterControllerOpts): UseCharacterControllerHandle";

const at = (file: string): URL => new URL(`../../../${file}`, import.meta.url);

function fencesOf(file: string) {
  expect(existsSync(at(file)), file).toBe(true);
  return extractFences(readFileSync(at(file), "utf8"), file).filter(
    (fence) => fence.language === "ts",
  );
}

describe("character controller guide", () => {
  it("example compiles", () => {
    for (const file of PAGES) {
      const fences = fencesOf(file);
      expect(fences.some((fence) => fence.code.includes("useCharacterController({"))).toBe(true);
      expect(fences.map((fence) => fence.tag)).toEqual(fences.map(() => "check"));
      expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
      expect(readFileSync(at(file), "utf8")).toContain(SIGNATURE);
    }
  });

  it("menus and same code", () => {
    const [en, fr] = PAGES.map((file) => fencesOf(file).map((fence) => fence.code));
    expect(fr).toEqual(en);
    const menus = readFileSync(at("docs/.vitepress/config.ts"), "utf8");
    expect(menus).toContain("link: '/physics/character-controller'");
    expect(menus).toContain("link: '/fr/physics/character-controller'");
  });
});
