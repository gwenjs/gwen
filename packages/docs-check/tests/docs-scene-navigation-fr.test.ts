import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "docs/fr/essentials/scene-navigation.md";
const EN_PAGE = "docs/essentials/scene-navigation.md";
const OLD_PAGE = "docs/fr/essentials/scene-router.md";

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8");
  } catch {
    return "";
  }
}

function fencesOf(file: string): Fence[] {
  return extractFences(textOf(file), file);
}

/** Every French markdown page under `docs/fr/`. */
function frenchPages(dir = path.join(repoRoot, "docs", "fr")): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "node_modules") return [];
    if (statSync(full).isDirectory()) return frenchPages(full);
    return name.endsWith(".md") ? [full] : [];
  });
}

describe("French scene navigation page", () => {
  it("the French router page is deleted and no French page or sidebar line links to it", () => {
    expect(existsSync(path.join(repoRoot, PAGE))).toBe(true);
    expect(existsSync(path.join(repoRoot, OLD_PAGE))).toBe(false);
    const linking = frenchPages()
      .filter((file) => readFileSync(file, "utf8").includes("/fr/essentials/scene-router"))
      .map((file) => path.relative(repoRoot, file));
    expect(linking).toEqual([]);
    const config = textOf("docs/.vitepress/config.ts").split("\n");
    expect(config.filter((line) => line.includes("/fr/essentials/scene-router"))).toEqual([]);
  });

  it("the French navigation page names none of the deleted router names", () => {
    const page = textOf(PAGE);
    expect(page).toContain("useScenes");
    for (const name of [
      "defineSceneRouter",
      "useSceneRouter",
      "nav.send",
      "overlay: true",
      "pauseUnderlying",
    ]) {
      expect([name, page.includes(name)]).toEqual([name, false]);
    }
  });

  it("the French navigation page has the same code fences as the English page", () => {
    const english = fencesOf(EN_PAGE);
    const french = fencesOf(PAGE);
    expect(english).toHaveLength(6);
    expect(french).toHaveLength(6);
    expect(english.filter((fence) => fence.tag === "check")).toHaveLength(6);
    const strip = ({ language, tag, code }: Fence) => ({ language, tag, code });
    expect(french.map(strip)).toEqual(english.map(strip));
  });

  it("the French navigation page lists the seven refusal reasons and the limit 8", () => {
    const page = textOf(PAGE);
    expect(page).toContain("useScenes");
    for (const reason of [
      "denied",
      "superseded",
      "stopped",
      "empty-history",
      "already-open",
      "not-open",
      "too-deep",
    ]) {
      expect([reason, page.includes(reason)]).toEqual([reason, true]);
    }
    expect(page).toContain("au plus 8 overlays");
  });

  it("the French navigation page states the three behaviours", () => {
    const page = textOf(PAGE);
    expect(page).toContain("useScenes");
    const lower = page.toLowerCase();
    for (const sentence of [
      "`replace` ferme tous les overlays",
      "une scène conservée vit aussi longtemps que son entrée d'historique",
      "`back()` ne renvoie aucune valeur",
    ]) {
      expect([sentence, lower.includes(sentence)]).toEqual([sentence, true]);
    }
  });

  it("the French navigation page says only clearHistory destroys a kept scene and gives the close result", () => {
    const page = textOf(PAGE);
    expect(page).toContain("useScenes");
    expect(page).not.toContain("`replace` de la maison vers le titre détruit la ville");
    expect(page).toContain("`clearHistory: true`");
    expect(page.toLowerCase()).toContain("au plus 4 scènes sont conservées");
    expect(page).toContain(
      "`scene` est la scène désormais au sommet et `from` est l'overlay fermé",
    );
  });

  it("the French navigation page opens with a two-file next level example", () => {
    const page = textOf(PAGE);
    const next = page.indexOf("## Niveau suivant\n");
    expect([next > 0, next < page.indexOf("## Menu pause")]).toEqual([true, true]);
    const english = fencesOf(EN_PAGE).filter((fence) => fence.tag === "check");
    const french = fencesOf(PAGE).filter((fence) => fence.tag === "check");
    expect(french[0]?.code).toContain('scenes.replace("Level2")');
    expect(french[1]?.code).toContain('defineScene("Level2"');
    expect(french.slice(0, 2).map((fence) => fence.code)).toEqual(
      english.slice(0, 2).map((fence) => fence.code),
    );
  });

  it("the French sidebar and scenes.md point to the navigation page", () => {
    expect(textOf(PAGE)).toContain("useScenes");
    const config = textOf("docs/.vitepress/config.ts").split("\n");
    expect(
      config.filter(
        (line) =>
          line.includes("text: 'Navigation entre scènes'") &&
          line.includes("link: '/fr/essentials/scene-navigation'"),
      ),
    ).toHaveLength(1);
    expect(textOf("docs/fr/essentials/scenes.md")).toContain("/fr/essentials/scene-navigation");
  });

  it("the French navigation page fences type-check", () => {
    expect(textOf(PAGE)).toContain("useScenes");
    const tagged = fencesOf(PAGE).filter((fence) => fence.tag === "check" || fence.tag === "run");
    expect(tagged.length).toBeGreaterThanOrEqual(5);
    expect(checkFences(tagged)).toEqual([]);
  });
});
