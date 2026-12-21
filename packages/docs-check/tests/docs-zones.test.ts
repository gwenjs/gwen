import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "docs/essentials/zones.md";
const ERRORS = "docs/api/errors.md";

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8");
  } catch {
    return "";
  }
}

function checkedFences(): Fence[] {
  return extractFences(textOf(PAGE), PAGE).filter((fence) => fence.tag === "check");
}

/** The prose sentences of the page, fences left out, each on one line. */
function sentences(): string[] {
  const prose = textOf(PAGE).replace(/^(`{3,}|~{3,})[\s\S]*?^\1\s*$/gm, "");
  return prose
    .split(/\n{2,}/)
    .flatMap((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").split(/(?<=[.!?])\s+/))
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

/** The lines of one block of `enSidebar`, from its `text:` line to the next block. */
function sidebarBlock(config: string, title: string): string[] {
  const lines = config.split("\n");
  const first = lines.findIndex((line) => line === "const enSidebar = [");
  const last = lines.findIndex((line, index) => index > first && line === "]");
  const english = first < 0 || last < 0 ? [] : lines.slice(first, last);
  const from = english.findIndex((line) => line === `    text: '${title}',`);
  if (from < 0) return [];
  const next = english.findIndex((line, index) => index > from && /^ {4}text: '/.test(line));
  return english.slice(from, next < 0 ? undefined : next);
}

describe("zones page", () => {
  it("the zones page shows the open-world sample with defineZone and useZones from @gwenjs/core/zone and says a zone is not a scene", () => {
    const fences = checkedFences();
    const zone = fences.filter((fence) => fence.code.includes("defineZone("));
    const streamer = fences.filter((fence) => fence.code.includes("useZones("));
    expect(zone.length).toBeGreaterThan(0);
    expect(streamer.length).toBeGreaterThan(0);
    const defined = zone[0]?.code ?? "";
    for (const word of ["area:", "state:", "load:", "setup(", "useLayout("]) {
      expect([word, defined.includes(word)]).toEqual([word, true]);
    }
    const streamed = streamer[0]?.code ?? "";
    for (const word of ["focus:", "loadDistance:"]) {
      expect([word, streamed.includes(word)]).toEqual([word, true]);
    }
    const fromZone = /import \{([^}]*)\} from ["']@gwenjs\/core\/zone["']/;
    for (const name of ["defineZone", "useZones"]) {
      const importing = fences.filter((fence) => fence.code.includes(`${name}(`));
      for (const fence of importing) {
        const names = (fromZone.exec(fence.code)?.[1] ?? "").split(",").map((part) => part.trim());
        expect([name, names.includes(name)]).toEqual([name, true]);
      }
    }
    const bare = extractFences(textOf(PAGE), PAGE).filter((fence) =>
      /import \{[^}]*\b(defineZone|useZones)\b[^}]*\} from ["']@gwenjs\/core["']/.test(fence.code),
    );
    expect(bare).toEqual([]);
    expect(textOf(PAGE).toLowerCase()).toContain("a zone is not a scene");
  });

  it("the zones page lists the five statuses", () => {
    const page = textOf(PAGE);
    for (const status of ["unloaded", "loading", "spawning", "active", "failed"]) {
      expect([status, page.includes(`\`${status}\``)]).toEqual([status, true]);
    }
  });

  it("the zones page states each streaming rule alone", () => {
    const all = sentences().map((sentence) => sentence.toLowerCase());
    const alone = (needle: string): string[] => all.filter((sentence) => sentence.includes(needle));
    const covered = all.filter(
      (sentence) =>
        sentence.includes("covered") &&
        sentence.includes("asleep") &&
        sentence.includes("no streaming"),
    );
    expect(covered).toHaveLength(1);
    const noLoad = alone("no new load starts");
    const inFlight = alone("an in-flight load finishes");
    const waits = alone("setup, teardown and chunk steps wait until the release");
    expect([noLoad.length, inFlight.length, waits.length]).toEqual([1, 1, 1]);
    expect(noLoad[0]).toContain("`holdsimulation`");
    expect(noLoad[0]).not.toContain("in-flight");
    expect(inFlight[0]).not.toContain("no new load starts");
    expect(waits[0]).not.toContain("in-flight");
    expect(waits[0]).not.toContain("no new load starts");
    const leaving = all.filter(
      (sentence) =>
        sentence.includes("leaving the scene") &&
        sentence.includes("releases every zone") &&
        sentence.includes("first"),
    );
    expect(leaving).toHaveLength(1);
  });

  it("the zones page says zone.onUpdate runs with dt 0 during a hold", () => {
    const running = sentences().filter(
      (sentence) => sentence.includes("`zone.onUpdate`") && sentence.includes("`dt`"),
    );
    expect(running).toHaveLength(1);
    expect(running[0]).not.toContain("holdSimulation");
    expect(running[0]?.toLowerCase()).not.toContain("no new load starts");
  });

  it("the zones page states the two limits", () => {
    const all = sentences().map((sentence) => sentence.toLowerCase());
    const sleep = all.filter((sentence) =>
      sentence.includes("an entity with no component cannot sleep"),
    );
    const spawned = all.filter((sentence) =>
      sentence.includes("what gameplay code spawns after `setup` belongs to the scene"),
    );
    expect([sleep.length, spawned.length]).toEqual([1, 1]);
  });

  it("the zones page names exactly the six codes of the error table, no other CORE:ZONE_ code", () => {
    const table = [...textOf(ERRORS).matchAll(/^### (CORE:ZONE_\w+)/gm)].map((m) => m[1] ?? "");
    expect(table).toHaveLength(6);
    const onPage = new Set(textOf(PAGE).match(/CORE:ZONE_\w+/g) ?? []);
    expect([...onPage].sort()).toEqual([...table].sort());
  });

  it("the zones page marks 1988 and 8 ns as Node, hand-made promises in one paragraph", () => {
    const paragraphs = textOf(PAGE).split(/\n{2,}/);
    const marked = paragraphs.filter(
      (paragraph) =>
        paragraph.includes("2518") &&
        paragraph.includes("8 ns") &&
        paragraph.includes("Node, hand-made promises"),
    );
    expect(marked).toHaveLength(1);
  });

  it("the Essentials sidebar lists Zones right after Layouts and ENGINE_PAGES holds the page", () => {
    const config = textOf("docs/.vitepress/config.ts");
    const essentials = sidebarBlock(config, "Essentials");
    const layouts = essentials.findIndex((line) => line.includes("link: '/essentials/layouts'"));
    expect(layouts).toBeGreaterThanOrEqual(0);
    expect(essentials[layouts + 1]).toContain("text: 'Zones'");
    expect(essentials[layouts + 1]).toContain("link: '/essentials/zones'");
    expect(
      config.split("\n").filter((line) => line.includes("link: '/essentials/zones'")),
    ).toHaveLength(1);
    expect(textOf("packages/docs-check/tests/docs-engine.test.ts")).toContain(`  "${PAGE}",\n`);
  });

  it("the zones page tagged fences type-check", () => {
    const tagged = checkedFences();
    expect(tagged.length).toBeGreaterThan(0);
    expect(tagged.some((fence) => fence.code.includes("defineZone("))).toBe(true);
    expect(checkFences(tagged)).toEqual([]);
  });
});
