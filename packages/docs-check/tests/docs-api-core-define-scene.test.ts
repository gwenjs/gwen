/** @file The `defineScene` entry of the core API pages says what the function returns and when the factory runs. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const HEADING = "defineScene(name, factory, options?)";

/** The entry: from its heading up to the next `###` or `####` heading outside a fence. */
function entry(file: string): string {
  const lines = readFileSync(path.join(repoRoot, file), "utf8").split(/\r?\n/);
  const taken: string[] = [];
  let fence: string | undefined;
  let inside = false;
  for (const text of lines) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
    if (mark !== undefined) {
      if (fence === undefined) fence = mark;
      else if (mark.startsWith(fence)) fence = undefined;
    }
    const title = fence === undefined ? /^#{3,4}\s+(.+?)\s*$/.exec(text)?.[1] : undefined;
    if (title !== undefined) {
      if (inside) break;
      if (title === HEADING) inside = true;
    }
    if (inside) taken.push(text);
  }
  return taken.join("\n");
}

/** What the entry says: each banned phrase it still holds, each required phrase it lacks. */
function verdict(file: string, banned: string[], required: string[]) {
  const text = entry(file);
  return {
    found: text !== "",
    banned: banned.filter((phrase) => text.includes(phrase)),
    missing: required.filter((phrase) => !text.includes(phrase)),
  };
}

/** The `factory` row of the parameter table of the entry. */
function factoryRow(file: string): string {
  return (
    entry(file)
      .split("\n")
      .find((line) => line.startsWith("| factory |")) ?? ""
  );
}

/** The fence of the section `heading` of a navigation page that defines the scene `Level`. */
function levelFence(file: string, heading: string): string {
  const page = readFileSync(path.join(repoRoot, file), "utf8");
  const section = page.split("\n## ").find((part) => part.startsWith(`${heading}\n`)) ?? "";
  const fences = extractFences(section, file);
  return fences.find((fence) => fence.code.includes('defineScene("Level"'))?.code ?? "";
}

describe("the defineScene entry of the core API pages", () => {
  it("the EN defineScene entry says each entry and an object, not cached or callable", () => {
    expect(
      verdict(
        "docs/api/core.md",
        ["cached", "only executed once", "callable", "at bootstrap"],
        ["each entry", "object", "sceneName", "factory", "options"],
      ),
    ).toEqual({ found: true, banned: [], missing: [] });
  });

  it("the FR defineScene entry says each entry and an object, not cached or callable", () => {
    expect(
      verdict(
        "docs/fr/api/core.md",
        ["mis en cache", "une seule fois", "appelable", "au démarrage"],
        ["à chaque entrée", "objet", "sceneName", "factory", "options"],
      ),
    ).toEqual({ found: true, banned: [], missing: [] });
  });

  it("the pages name self.params", () => {
    const pages = [
      {
        api: "docs/api/core.md",
        guide: "docs/essentials/scene-navigation.md",
        heading: "Params",
      },
      {
        api: "docs/fr/api/core.md",
        guide: "docs/fr/essentials/scene-navigation.md",
        heading: "Paramètres",
      },
    ];

    expect(
      pages.map(({ api, guide, heading }) => ({
        row: factoryRow(api).includes("self.params"),
        example: levelFence(guide, heading).includes("self.params"),
      })),
    ).toEqual([
      { row: true, example: true },
      { row: true, example: true },
    ]);
  });
});
