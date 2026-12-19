import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "docs/fr/essentials/time-and-pause.md";
const EN_PAGE = "docs/essentials/time-and-pause.md";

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

/** The text of a page without its code fences. */
function proseOf(file: string): string {
  return textOf(file).replace(/^[ ]*(`{3,}|~{3,})[\s\S]*?^[ ]*\1[ ]*$/gm, "");
}

/** Every inline code token of a page, outside the fences. */
function inlineCode(file: string): string[] {
  return [...proseOf(file).matchAll(/`([^`\n]+)`/g)].map((match) => match[1] ?? "");
}

describe("French time and pause page", () => {
  it("the French time page has the same code fences as the English page", () => {
    const english = fencesOf(EN_PAGE);
    const french = fencesOf(PAGE);
    expect(english.length).toBeGreaterThanOrEqual(1);
    expect(french).toHaveLength(english.length);
    const strip = ({ language, tag, code }: Fence) => ({ language, tag, code });
    expect(french.map(strip)).toEqual(english.map(strip));
  });

  it("the French time page names the hold reasons, features.hiddenHold and pausable", () => {
    const page = textOf(PAGE);
    const items = page.split("\n").filter((line) => line.startsWith("- "));
    for (const reason of ["game", "navigation", "overlay", "hidden", "hmr"]) {
      const listed = items.filter((line) => line.startsWith(`- \`${reason}\``));
      expect([reason, listed.length]).toEqual([reason, 1]);
    }
    expect(page).toContain("`features.hiddenHold: false`");
    expect(page).toContain("`engine.time.pausable`");
    // Every code token of the English prose stays in the French prose, untranslated.
    const french = new Set(inlineCode(PAGE));
    const missing = inlineCode(EN_PAGE).filter((token) => !french.has(token));
    expect(missing).toEqual([]);
    for (const code of ["CORE:FEATURE_DISABLED", "simulationHold", "engine:timescale"]) {
      expect([code, page.includes(code)]).toEqual([code, true]);
    }
    expect(page).toContain("0.25");
    // Internal links point to the French pages.
    for (const link of [
      "](/fr/advanced/build-flags)",
      "](/fr/essentials/engine)",
      "](/fr/essentials/scene-navigation)",
    ]) {
      expect([link, page.includes(link)]).toEqual([link, true]);
    }
    for (const english of ["](/essentials/", "](/advanced/", "](/api/"]) {
      expect([english, page.includes(english)]).toEqual([english, false]);
    }
  });

  it("the French time page has at least 2 tagged fences and they type-check", () => {
    const isTagged = (fence: Fence) => fence.tag === "check" || fence.tag === "run";
    const english = fencesOf(EN_PAGE).filter(isTagged);
    const tagged = fencesOf(PAGE).filter(isTagged);
    expect(english.length).toBeGreaterThanOrEqual(2);
    expect(tagged).toHaveLength(english.length);
    expect(checkFences(tagged)).toEqual([]);
  });
});
