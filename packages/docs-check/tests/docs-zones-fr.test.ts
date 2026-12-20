import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "docs/fr/essentials/zones.md";
const EN_PAGE = "docs/essentials/zones.md";
const ERRORS = "docs/fr/api/errors.md";
const CONFIG = "docs/.vitepress/config.ts";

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

/** The body of the section `heading`, from the line after it to the next `## ` line. */
function sectionOf(page: string, heading: string): string {
  const lines = page.split("\n");
  const start = lines.indexOf(heading);
  if (start < 0) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

/** The prose sentences of a text, fences left out, each on one line. */
function sentencesOf(text: string): string[] {
  const prose = text.replace(/^(`{3,}|~{3,})[\s\S]*?^\1\s*$/gm, "");
  return prose
    .split(/\n{2,}/)
    .flatMap((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").split(/(?<=[.!?])\s+/))
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

describe("French zones page", () => {
  it("the French zones page has the same code fences as the English page", () => {
    const english = fencesOf(EN_PAGE);
    const french = fencesOf(PAGE);
    expect(english.length).toBeGreaterThanOrEqual(1);
    expect(french).toHaveLength(english.length);
    const strip = ({ language, tag, code }: Fence) => ({ language, tag, code });
    expect(french.map(strip)).toEqual(english.map(strip));
  });

  it("the French zones page lists the five statuses", () => {
    const page = textOf(PAGE);
    expect(page).not.toBe("");
    for (const status of ["unloaded", "loading", "spawning", "active", "failed"]) {
      expect([status, page.includes(`\`${status}\``)]).toEqual([status, true]);
    }
  });

  it("the French zones page links the six codes of the French errors page with exact anchors and no English link", () => {
    const page = textOf(PAGE);
    expect(page).not.toBe("");
    const headings = [...textOf(ERRORS).matchAll(/^### (CORE:ZONE_\w+) \{#([^}]+)\}/gm)];
    expect(headings).toHaveLength(6);
    for (const [, code, anchor] of headings) {
      const link = `[${code}](/fr/api/errors#${anchor})`;
      expect([link, page.includes(link)]).toEqual([link, true]);
    }
    expect(page.includes("](/api/")).toBe(false);
  });

  it("the French zones page keeps the streaming rules and the two limits of the English page", () => {
    const page = textOf(PAGE);
    const rules = sectionOf(page, "## Règles de streaming");
    const limits = sectionOf(page, "## Limites");
    expect(rules).not.toBe("");
    expect(limits).not.toBe("");
    const ruleSentences = sentencesOf(rules);
    expect(ruleSentences).toHaveLength(9);
    for (const word of ["`loadDistance * 1.5`", "`maxLoading`", "`unloadDistance`"]) {
      expect([word, rules.includes(word)]).toEqual([word, true]);
    }
    const running = ruleSentences.filter(
      (sentence) => sentence.includes("`zone.onUpdate`") && sentence.includes("`dt`"),
    );
    expect(running).toHaveLength(1);
    expect(running[0]).not.toContain("holdSimulation");
    const held = ruleSentences.filter((sentence) => sentence.includes("`holdSimulation`"));
    expect(held).toHaveLength(1);
    for (const word of ["loadDistance", "maxLoading", "chunkSize"]) {
      expect([word, held[0]?.includes(word)]).toEqual([word, false]);
    }
    const limitSentences = sentencesOf(limits);
    expect(limitSentences).toHaveLength(2);
    const component = limitSentences.filter((sentence) => sentence.includes("composant"));
    const setup = limitSentences.filter((sentence) => sentence.includes("setup"));
    expect([component.length, setup.length]).toEqual([1, 1]);
    expect(component[0]?.includes("setup")).toBe(false);
  });

  it("the French zones page keeps the cost numbers and their measurement caveat in one paragraph", () => {
    const paragraphs = textOf(PAGE).split(/\n{2,}/);
    const marked = paragraphs.filter(
      (paragraph) =>
        /1988 (B|octets)/.test(paragraph) &&
        ["8 ns", "100", "Node", "promesses", "navigateur"].every((word) =>
          paragraph.includes(word),
        ),
    );
    expect(marked).toHaveLength(1);
  });

  it("the French zones page tagged fences type-check", () => {
    const tagged = fencesOf(PAGE).filter((fence) => fence.tag === "check" || fence.tag === "run");
    expect(tagged.length).toBeGreaterThan(0);
    expect(tagged.some((fence) => fence.code.includes("defineZone("))).toBe(true);
    expect(checkFences(tagged)).toEqual([]);
  });

  it("the French sidebar has one zones entry right after Layouts", () => {
    const lines = textOf(CONFIG).split("\n");
    const linking = (link: string) => lines.filter((line) => line.includes(`link: '${link}'`));
    expect(linking("/fr/essentials/zones")).toHaveLength(1);
    const layouts = lines.findIndex((line) => line.includes("link: '/fr/essentials/layouts'"));
    expect(layouts).toBeGreaterThanOrEqual(0);
    expect(lines[layouts + 1]).toBe("      { text: 'Zones', link: '/fr/essentials/zones' },");
  });
});
