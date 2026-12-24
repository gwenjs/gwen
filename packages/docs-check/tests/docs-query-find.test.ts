/** @file The systems guides teach `first`, `find` and `some` with one run example. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ROWS = ["| `query.first()` |", "| `query.find(test)` |", "| `query.some(test)` |"];
const NAMES = ["`first()`", "`find(test)`", "`some(test)`"];

/** The text under the heading `title`, up to the next heading of its level or above. */
function section(file: string, title: string): string {
  const text = readFileSync(path.join(repoRoot, file), "utf8");
  const after = text.split(`\n${title}\n`)[1] ?? "";
  return after.split(new RegExp(`\\n#{1,${title.indexOf(" ")}} `))[0] ?? "";
}

const missing = (text: string, phrases: string[]) => phrases.filter((one) => !text.includes(one));
/** What one language lacks, and its run example. */
function lacks(dir: string, find: string, summary: string, entry: string) {
  const guide = `${dir}/essentials/systems.md`;
  const example = /```ts run\n([\s\S]*?)\n```/.exec(section(guide, find))?.[1] ?? "";
  return {
    example,
    calls: missing(example, [".first()", ".find(", ".some("]),
    rows: missing(section(guide, summary), ROWS),
    api: missing(section(`${dir}/api/core.md`, entry), NAMES),
  };
}

it("docs teach find", () => {
  const en = lacks("docs", "## Find one entity", "## API Summary", "#### useQuery(components)");
  const titles = ["## Trouver une entité", "## Résumé de l'API"] as const;
  const fr = lacks("docs/fr", ...titles, "### useQuery(components)");
  expect([en.calls, en.rows, en.api, fr.calls, fr.rows, fr.api]).toEqual([[], [], [], [], [], []]);
  expect(fr.example).toBe(en.example);
});
