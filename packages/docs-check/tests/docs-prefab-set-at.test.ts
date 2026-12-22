/** @file The prefab pages show `set.at(`; the guide gives it a section of its own. EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function page(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The `## ` section right before `next`, from its heading line. Empty when `next` is absent. */
function sectionBefore(file: string, next: string): { heading: string; text: string } {
  const lines = page(file).split(/\r?\n/);
  const end = lines.indexOf(next);
  for (let i = end - 1; i >= 0; i -= 1) {
    const line = lines[i] ?? "";
    if (line.startsWith("## ")) return { heading: line, text: lines.slice(i, end).join("\n") };
  }
  return { heading: "", text: "" };
}

/** The guide: a new section, after the `init` one, with `set.at(` in a tagged ts fence. */
function guideShows(file: string, init: string, next: string): boolean {
  const { heading, text } = sectionBefore(file, next);
  return (
    heading !== init &&
    extractFences(text, file).some(
      (fence) => fence.language === "ts" && fence.tag !== null && fence.code.includes("set.at("),
    )
  );
}

it("the four prefab pages show set.at", () => {
  expect({
    api: page("docs/api/core.md").includes("set.at("),
    apiFr: page("docs/fr/api/core.md").includes("set.at("),
    guide: guideShows(
      "docs/essentials/prefabs.md",
      "## Spawn data with `init`",
      "## Spawn Overrides",
    ),
    guideFr: guideShows(
      "docs/fr/essentials/prefabs.md",
      "## Données de spawn avec `init`",
      "## Surcharges de spawn",
    ),
  }).toEqual({ api: true, apiFr: true, guide: true, guideFr: true });
});

it("the prefab guide says a pool reuse applies set.at", () => {
  expect({
    en: page("docs/essentials/prefabs.md").includes(
      "An actor pool applies `set.at` when it creates an instance and when it reuses one.",
    ),
    fr: page("docs/fr/essentials/prefabs.md").includes(
      "Un pool d'acteurs applique `set.at` quand il crée une instance et quand il la réutilise.",
    ),
  }).toEqual({ en: true, fr: true });
});
