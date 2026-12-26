import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function pageText(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

interface Guide {
  file: string;
  own: "physics2d" | "physics3d";
  lang: "en" | "fr";
}

const GUIDES: readonly Guide[] = [
  { file: "docs/physics/physics2d-composables.md", own: "physics2d", lang: "en" },
  { file: "docs/fr/physics/physics2d-composables.md", own: "physics2d", lang: "fr" },
  { file: "docs/physics/physics3d-composables.md", own: "physics3d", lang: "en" },
  { file: "docs/fr/physics/physics3d-composables.md", own: "physics3d", lang: "fr" },
];

const API_PAGES = [
  "docs/api/physics2d.md",
  "docs/fr/api/physics2d.md",
  "docs/api/physics3d.md",
  "docs/fr/api/physics3d.md",
];

const WORDS = {
  en: {
    heading: "### Trigger zones",
    old: "### Sensor Events",
    entered: /\bentered\b/,
    now: /\bnow\b/,
    count: /\bcounts?\b/,
    negation: /\b(no|not)\b/,
  },
  fr: {
    heading: "### Zones de déclenchement",
    old: "### Événements des capteurs",
    // `\b` does not stop after an accented letter.
    entered: /entré/,
    now: /\bmaintenant\b/,
    count: /\bcompten?t?\b/,
    negation: /\b(aucun|aucune|pas)\b/,
  },
};

/** The text under `heading`, up to the next heading of level 1 to 3 outside a fence. */
function sectionOf(markdown: string, heading: string): string {
  const lines = markdown.split("\n");
  const body: string[] = [];
  let fenced = false;
  for (const line of lines.slice(lines.indexOf(heading) + 1)) {
    if (line.startsWith("```")) fenced = !fenced;
    if (!fenced && /^#{1,3} /.test(line)) break;
    body.push(line);
  }
  return body.join("\n");
}

function guideSection(guide: Guide): string {
  const markdown = pageText(guide.file);
  const { heading } = WORDS[guide.lang];
  const found = markdown.split("\n").filter((line) => line === heading).length;
  expect({ file: guide.file, sections: found }).toEqual({ file: guide.file, sections: 1 });
  return sectionOf(markdown, heading);
}

/** The sentences of the section, fences left out. */
function sentences(section: string): string[] {
  return section
    .replace(/^```[\s\S]*?^```$/gm, "")
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((sentence) => sentence.trim() !== "");
}

describe("trigger zones pages", () => {
  it("the physics guides and API pages name no sensor function and keep one API trigger zones section", () => {
    for (const file of [...GUIDES.map((guide) => guide.file), ...API_PAGES]) {
      const named = pageText(file).match(/onSensor(Enter|Exit)/g) ?? [];
      expect({ file, named: named.length }).toEqual({ file, named: 0 });
    }
    for (const file of API_PAGES) {
      const anchors = pageText(file).match(/^#{2,4} .*\{#trigger-zones\}$/gm) ?? [];
      expect({ file, anchors: anchors.length }).toEqual({ file, anchors: 1 });
    }
  });

  it("each physics guide has one trigger zones section with a checked handle example", () => {
    const fences: Fence[] = [];
    for (const guide of GUIDES) {
      const { file, own } = guide;
      const old = pageText(file)
        .split("\n")
        .filter((line) => line === WORDS[guide.lang].old).length;
      expect({ file, old }).toEqual({ file, old: 0 });
      const checked = extractFences(guideSection(guide), file).filter(
        (fence) => fence.tag === "check",
      );
      expect({ file, checked: checked.length }).toEqual({ file, checked: 1 });
      const code = checked[0]?.code ?? "";
      for (const part of ["sensor: true", ".onEnter(", ".onExit(", ".touching"]) {
        expect(code, file).toContain(part);
      }
      expect(code, file).toMatch(new RegExp(`from ["']@gwenjs/${own}["']`));
      fences.push(...checked);
    }
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  });

  it("each guide section says who other is, what touching counts and, in 2D only, what a tilemap does", () => {
    for (const guide of GUIDES) {
      const { file, own } = guide;
      const words = WORDS[guide.lang];
      const section = guideSection(guide);
      const said = sentences(section);
      const holds = (name: string, word: RegExp): boolean =>
        said.some((sentence) => sentence.includes(name) && word.test(sentence));
      expect({ file, other: holds("`other`", words.entered) }).toEqual({ file, other: true });
      expect({ file, touching: holds("`touching`", words.now) }).toEqual({ file, touching: true });
      if (own === "physics2d") {
        const tilemap = said.some(
          (sentence) =>
            /tilemap/i.test(sentence) &&
            sentence.includes("`onEnter`") &&
            words.count.test(sentence) &&
            words.negation.test(sentence),
        );
        expect({ file, tilemap }).toEqual({ file, tilemap: true });
      } else {
        expect({ file, tilemap: /tilemap/i.test(section) }).toEqual({ file, tilemap: false });
      }
    }
  });

  it("the physics3d API top example registers on the zone handle", () => {
    for (const file of ["docs/api/physics3d.md", "docs/fr/api/physics3d.md"]) {
      const top = extractFences(pageText(file), file)[0]?.code ?? "";
      expect(top, file).toContain("zone.onEnter(");
    }
  });
});
