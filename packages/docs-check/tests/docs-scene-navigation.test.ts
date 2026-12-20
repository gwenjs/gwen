import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "docs/essentials/scene-navigation.md";
const OLD_PAGE = "docs/essentials/scene-router.md";

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8");
  } catch {
    return "";
  }
}

function pageFences(): Fence[] {
  return extractFences(textOf(PAGE), PAGE);
}

/** Every English markdown page: `docs/` without `docs/fr/` and without the superpowers notes. */
function englishPages(dir = path.join(repoRoot, "docs")): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (full === path.join(repoRoot, "docs", "fr") || name === "node_modules") return [];
    if (statSync(full).isDirectory()) return englishPages(full);
    return name.endsWith(".md") ? [full] : [];
  });
}

describe("scene navigation page", () => {
  it("the router page is deleted and the navigation page exists", () => {
    expect(textOf(PAGE)).toContain("useScenes");
    expect(existsSync(path.join(repoRoot, OLD_PAGE))).toBe(false);
    expect(existsSync(path.join(repoRoot, PAGE))).toBe(true);
  });

  it("no English page links to the router page and the French sidebar has no router entry", () => {
    expect(textOf(PAGE)).toContain("useScenes");
    const linking = englishPages()
      .filter((file) => readFileSync(file, "utf8").includes("/essentials/scene-router"))
      .map((file) => path.relative(repoRoot, file));
    expect(linking).toEqual([]);
    const config = textOf("docs/.vitepress/config.ts").split("\n");
    expect(config.filter((line) => line.includes("'/essentials/scene-router'"))).toEqual([]);
    expect(config.filter((line) => line.includes("'/fr/essentials/scene-router'"))).toEqual([]);
    expect(
      config.filter(
        (line) =>
          line.includes("text: 'Scene Navigation'") &&
          line.includes("link: '/essentials/scene-navigation'"),
      ),
    ).toHaveLength(1);
  });

  it("the navigation page names none of the deleted router names", () => {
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

  it("the navigation page shows the two-file pause menu", () => {
    expect(textOf(PAGE)).toContain("useScenes");
    const checked = pageFences().filter((fence) => fence.tag === "check");
    const level = checked.filter((fence) => fence.code.includes('scenes.push("Pause")'));
    const pause = checked.filter((fence) => fence.code.includes("scenes.back()"));
    expect([level.length, pause.length]).toEqual([1, 1]);
    for (const fence of [...level, ...pause]) {
      expect(fence.code).toMatch(/import \{[^}]*\bonUpdate\b[^}]*\} from "@gwenjs\/core\/system"/);
      expect(fence.code).toContain("declare function pausePressed(): boolean;");
    }
    expect(level[0]?.code).toContain('defineScene("Level"');
    expect(pause[0]?.code).toContain('defineScene("Pause"');
    expect(pause[0]?.code).toContain('overlay: "modal"');
  });

  it("the navigation page lists the seven refusal reasons and the overlay limit 8", () => {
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
    expect(page).toContain("at most 8 overlays");
  });

  it("the navigation page states the three behaviours", () => {
    const page = textOf(PAGE);
    expect(page).toContain("useScenes");
    const lower = page.toLowerCase();
    for (const sentence of [
      "`replace` closes every overlay",
      "a kept scene lives as long as its history entry",
      "`back()` returns no value",
    ]) {
      expect([sentence, lower.includes(sentence)]).toEqual([sentence, true]);
    }
  });

  it("the navigation page says only clearHistory destroys a kept scene and gives the close result", () => {
    const page = textOf(PAGE);
    expect(page).toContain("useScenes");
    expect(page).not.toContain("`replace` from the house to the title destroys the town");
    expect(page).toContain("clearHistory: true");
    expect(page).toContain("4 scenes are kept");
    expect(page).toContain("`scene` is the scene now on top and `from` is the overlay closed");
  });

  it("the navigation page opens with a two-file next level example", () => {
    const page = textOf(PAGE);
    const next = page.indexOf("## Next level\n");
    expect([next > 0, next < page.indexOf("## Pause menu")]).toEqual([true, true]);
    const checked = pageFences().filter((fence) => fence.tag === "check");
    expect(checked[0]?.code).toContain('scenes.replace("Level2")');
    expect(checked[1]?.code).toContain('defineScene("Level2"');
    expect(checked[1]?.code).toContain("info?.from");
    expect(checkFences(checked.slice(0, 2))).toEqual([]);
  });

  it("the navigation page fences type-check and scenes.md links it", () => {
    expect(textOf(PAGE)).toContain("useScenes");
    const tagged = pageFences().filter((fence) => fence.tag === "check" || fence.tag === "run");
    expect(tagged.length).toBeGreaterThan(0);
    expect(checkFences(tagged)).toEqual([]);
    expect(textOf("docs/essentials/scenes.md")).toContain("/essentials/scene-navigation");
    const enginePages = textOf("packages/docs-check/tests/docs-engine.test.ts");
    expect(enginePages).toContain('"docs/essentials/scene-navigation.md"');
    expect(enginePages).not.toContain('"docs/essentials/scene-router.md"');
  });

  it("every example of the navigation page that imports a name is type-checked", () => {
    expect(textOf(PAGE)).toContain("useScenes");
    const unchecked = pageFences()
      .filter((fence) => fence.language === "ts" && fence.tag === null)
      .filter((fence) => /^import /m.test(fence.code))
      .map((fence) => `${fence.file}:${fence.line}`);
    expect(unchecked).toEqual([]);
  });

  it("the onEnter signature fence of api core declares info as required", () => {
    for (const file of ["docs/api/core.md", "docs/fr/api/core.md"]) {
      const text = textOf(file);
      const at = text.indexOf("cb: (params?: Record<string, unknown>, info");
      expect(at).toBeGreaterThan(0);
      const line = text.slice(at, text.indexOf("\n", at));
      expect(line).toContain("info: SceneEnterInfo");
      expect(line).not.toContain("info?:");
    }
  });

  it("no scene page reads info with optional chaining or calls it undefined", () => {
    const banned = [
      "info?.",
      "`info` can be `undefined`",
      "it can be `undefined`",
      "`info` peut valoir `undefined`",
      "il peut valoir `undefined`",
    ];
    const pages = ["api/core.md", "essentials/scenes.md", "essentials/scene-navigation.md"].flatMap(
      (page) => [`docs/${page}`, `docs/fr/${page}`],
    );
    const found = pages.flatMap((file) =>
      banned.filter((text) => textOf(file).includes(text)).map((text) => `${file}: ${text}`),
    );
    expect(found).toEqual([]);
  });
});
