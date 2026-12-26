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
const API_PAGES = ["api/physics2d", "api/physics3d", "fr/api/physics2d", "fr/api/physics3d"];
/** The game loop of the 2D guide: it holds with the default gravity, +Y down. */
const LOOP_2D = "velocity.y = hero.grounded ? (jump.pressed ? -300 : 0) : velocity.y + 900 * dt;";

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

  it("shows the 2D hero", () => {
    for (const file of PAGES) {
      const heroes = fencesOf(file).filter((fence) => fence.code.includes('"@gwenjs/physics2d"'));
      const code = heroes.map((fence) => fence.code).join("\n");
      expect(code, file).toContain("useCharacterController({");
      expect(code, file).toContain(LOOP_2D);
      expect(readFileSync(at(file), "utf8"), file).toContain("`gravity.y < 0`");
    }
  });

  it("API pages list the controller", () => {
    for (const page of API_PAGES) {
      const text = readFileSync(at(`docs/${page}.md`), "utf8");
      const [, entry = ""] = text.split(/^#+ useCharacterController\(options\?\).*$/m);
      const [own = ""] = entry.split(/^##/m);
      expect(own, page).toContain("UseCharacterControllerHandle");
      expect(own, page).toContain("/physics/character-controller");
      expect(own, page).not.toContain("```");
    }
  });
});
