/**
 * @file The `watchPause` example of the core API pages runs, and what is written of
 * `useOwnerVisibility` no longer lists the limits that `watchPause` lifted.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { runSnippet } from "../src/run.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

/** From the heading that starts with `title` up to the next heading of level 2 or 3. */
function section(file: string, title: string): string {
  const lines = read(file).split(/\r?\n/);
  const from = lines.findIndex((line) => /^#{2,3} /.test(line) && line.includes(title));
  if (from === -1) return "";
  const to = lines.findIndex((line, index) => index > from && /^#{2,3} /.test(line));
  return lines.slice(from, to === -1 ? undefined : to).join("\n");
}

/** The comment above `useOwnerVisibility`, as one line of text. */
function jsdoc(): string {
  const source = read("packages/renderer-core/src/use-owner-visibility.ts");
  const end = source.indexOf("export function useOwnerVisibility(");
  return source
    .slice(source.lastIndexOf("/**", end), end)
    .replace(/\n \*/g, " ")
    .replace(/\s+/g, " ");
}

/** What `text` says: each dropped limit it still holds, each kept one it lacks. */
const verdict = (text: string, dropped: string[], held: string[]) => ({
  found: text !== "",
  dropped: dropped.filter((phrase) => text.includes(phrase)),
  lacking: held.filter((phrase) => !text.includes(phrase)),
});

const clean = { found: true, dropped: [], lacking: [] };

const DROPPED_EN = [
  "never reads as dormant",
  "made under a modal scene is seen",
  "counts at the wake",
  "is seen at the wake",
  "paused before the modal scene",
];
const HELD_EN = ["no modal scene", "no component", "`false` then `true` at the wake"];

describe("watchPause docs", () => {
  it("example, limits", async () => {
    for (const file of ["docs/api/core.md", "docs/fr/api/core.md"]) {
      const fences = extractFences(section(file, "watchPause("), file);
      expect({ file, tags: fences.map((fence) => fence.tag) }).toEqual({
        file,
        tags: ["check", "run"],
      });
      expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
      for (const fence of fences.filter((one) => one.tag === "run")) {
        expect(fence.code).toContain("watchPause(");
        await runSnippet(fence.code, fence.file, fence.line);
      }
    }

    const en = section("docs/api/renderer-core.md", "useOwnerVisibility(");
    const fr = section("docs/fr/api/renderer-core.md", "useOwnerVisibility(");
    expect({
      en: verdict(en, DROPPED_EN, HELD_EN),
      fr: verdict(
        fr,
        [
          "jamais lu comme dormant",
          "fait sous une scène modale est vu",
          "compte au réveil",
          "est vu au réveil",
          "mis en pause avant l'ouverture",
        ],
        ["sans scène modale", "sans composant", "`false` puis `true` au réveil"],
      ),
      jsdoc: verdict(jsdoc(), DROPPED_EN, HELD_EN),
    }).toEqual({ en: clean, fr: clean, jsdoc: clean });
  });
});
