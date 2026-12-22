/** @file The prefabs guide teaches `init(props, set)`: spawn data, base order, the props rule, extra actor props. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

interface Guide {
  readonly file: string;
  readonly before: string;
  readonly heading: string;
  readonly after: string;
}

const EN: Guide = {
  file: "docs/essentials/prefabs.md",
  before: "## Using a Prefab in an Actor",
  heading: "## Spawn data with `init`",
  after: "## Spawn Overrides",
};
const FR: Guide = {
  file: "docs/fr/essentials/prefabs.md",
  before: "## Utiliser un prefab dans un acteur",
  heading: "## Données de spawn avec `init`",
  after: "## Surcharges de spawn",
};
const GUIDES: readonly Guide[] = [EN, FR];

function page(guide: Guide): string {
  return readFileSync(path.join(repoRoot, guide.file), "utf8");
}

/** The raw section, newlines kept, from its heading to the next `## ` line. Empty when absent. */
function section(guide: Guide): string {
  const lines = page(guide).split(/\r?\n/);
  const start = lines.indexOf(guide.heading);
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return [guide.heading, ...(end === -1 ? rest : rest.slice(0, end))].join("\n");
}

/** The section of each guide, each asserted found and non-empty before any content check. */
function found(): Array<{ guide: Guide; text: string }> {
  return GUIDES.map((guide) => {
    const text = section(guide);
    expect(text.length, `${guide.file}: section ${guide.heading} is missing`).toBeGreaterThan(0);
    return { guide, text };
  });
}

function tsFences(text: string, file: string): Fence[] {
  return extractFences(text, file).filter((fence) => fence.language === "ts");
}

/** The prose of a section: every line outside a fence, one line per entry. */
function proseLines(text: string): string[] {
  const out: string[] = [];
  let inside = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) {
      inside = !inside;
      continue;
    }
    if (!inside) out.push(line);
  }
  return out;
}

describe("docs-prefab-init", () => {
  it("prefab init guide: the section sits between Using a Prefab in an Actor and Spawn Overrides, EN and FR", () => {
    found();
    for (const guide of GUIDES) {
      const lines = page(guide).split(/\r?\n/);
      const before = lines.indexOf(guide.before);
      const own = lines.indexOf(guide.heading);
      const after = lines.indexOf(guide.after);
      expect(before, `${guide.file}: ${guide.before}`).toBeGreaterThanOrEqual(0);
      expect(after, `${guide.file}: ${guide.after}`).toBeGreaterThanOrEqual(0);
      expect(own, `${guide.file}: ${guide.heading}`).toBeGreaterThan(before);
      expect(own, `${guide.file}: ${guide.heading}`).toBeLessThan(after);
    }
  });

  it("prefab init guide: the section shows init(props, set) in a ts check fence from @gwenjs/core/actor", () => {
    for (const { guide, text } of found()) {
      const fences = tsFences(text, guide.file).filter((fence) => fence.tag === "check");
      const shown = fences.filter(
        (fence) =>
          /\binit:\s*\(\s*\w+\s*:\s*[^,]+,\s*set\s*\)\s*=>/.test(fence.code) &&
          /from\s+["']@gwenjs\/core\/actor["']/.test(fence.code) &&
          fence.code.includes("defineActor("),
      );
      expect(shown.length, guide.file).toBeGreaterThanOrEqual(1);
    }
  });

  it("prefab init guide: the annotate-the-props note sits before the second fence", () => {
    for (const { guide, text } of found()) {
      expect(tsFences(text, guide.file).length, guide.file).toBeGreaterThanOrEqual(2);
      const note = "init: (p: { x: number }, set) =>";
      let opened = 0;
      let inside = false;
      let noteAfterOpened: number | undefined;
      for (const line of text.split("\n")) {
        if (/^\s*```/.test(line)) {
          if (!inside) opened += 1;
          inside = !inside;
          continue;
        }
        if (!inside && line.includes(note)) noteAfterOpened = opened;
      }
      expect(noteAfterOpened, `${guide.file}: the note ${note} is prose of the section`).toBe(1);
    }
  });

  it("prefab init guide: the section states base order and run-once", () => {
    const rules: Array<[Guide, string, string]> = [
      [EN, "runs first", "once"],
      [FR, "d'abord", "une seule fois"],
    ];
    const sections = found();
    for (const [guide, first, once] of rules) {
      const text = sections.find((entry) => entry.guide === guide)?.text ?? "";
      const prose = proseLines(text).join(" ").replace(/\s+/g, " ");
      const sentences = prose.split(/(?<=[.!?])\s+/);
      const hit = sentences.filter(
        (sentence) => sentence.includes(first) && sentence.includes(once),
      );
      expect(
        hit.length,
        `${guide.file}: one sentence with "${first}" and "${once}"`,
      ).toBeGreaterThanOrEqual(1);
    }
  });

  it("prefab init guide: the section states the props rule with the type error text", () => {
    for (const { guide, text } of found()) {
      expect(text, guide.file).toContain("props must include the base prefab props");
    }
  });

  it("prefab init guide: an actor fence extends the prefab props with &", () => {
    for (const { guide, text } of found()) {
      const actorFences = tsFences(text, guide.file).filter(
        (fence) =>
          fence.tag === "check" &&
          fence.code.includes("defineActor(") &&
          /\(\s*props\s*:\s*\w+\s*&\s*\{/.test(fence.code),
      );
      expect(actorFences.length, guide.file).toBeGreaterThanOrEqual(1);
    }
  });

  it("prefab init guide: the section holds no pose, row or usePrefab text", () => {
    for (const { guide, text } of found()) {
      for (const banned of ["set.at", "set.row", "rotation", "usePrefab"]) {
        expect(text, `${guide.file}: ${banned}`).not.toContain(banned);
      }
    }
  });

  it("prefab init guide: EN and FR sections hold the same fence tags, two or more", () => {
    const [en, fr] = found();
    const tags = (entry: { guide: Guide; text: string } | undefined): Array<string | null> =>
      entry === undefined ? [] : tsFences(entry.text, entry.guide.file).map((fence) => fence.tag);
    expect(tags(en).length).toBeGreaterThanOrEqual(2);
    expect(tags(fr)).toEqual(tags(en));
  });
});
