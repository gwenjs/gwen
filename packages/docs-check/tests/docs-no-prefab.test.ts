import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** A `defineActor` call whose first argument is a function: no name, no prefab. */
const SHORT = /defineActor(?:<[^()]*>)?\(\s*\(/;

const PAGES = [
  {
    guide: "docs/essentials/actors.md",
    api: "docs/api/core.md",
    basics: "The Basics",
    summary: "API Summary",
    helps: "A prefab helps when",
    optional: "Optional",
  },
  {
    guide: "docs/fr/essentials/actors.md",
    api: "docs/fr/api/core.md",
    basics: "Les bases",
    summary: "Résumé de l'API",
    helps: "Un préfabriqué sert quand",
    optional: "Optionnel",
  },
];

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The text under `heading`, up to the next heading of the same level or above. */
function section(text: string, heading: string): string {
  const level = heading.indexOf(" ");
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start === -1) return "";
  const body: string[] = [];
  let inFence = false;
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence;
    const marks = /^(#+) /.exec(line)?.[1]?.length;
    if (!inFence && marks !== undefined && marks <= level) break;
    body.push(line);
  }
  return body.join("\n");
}

describe("docs, an actor with no prefab", () => {
  it("short actor form", () => {
    const found = PAGES.map((page) => {
      const guide = read(page.guide);
      const first = extractFences(guide, page.guide).find((fence) =>
        fence.code.includes("defineActor("),
      );
      const basics = section(guide, `## ${page.basics}`);
      const api = read(page.api);
      // The French page has this heading one level above the English one.
      const heading = api.split("\n").find((line) => /^#{3,4} defineActor\(/.test(line)) ?? "";
      const reference = section(api, heading);
      const prefabRow = reference.split("\n").find((line) => line.startsWith("| `prefab` |"));
      return {
        page: page.guide,
        firstExample: SHORT.test(first?.code ?? ""),
        basics: extractFences(basics, page.guide).some((fence) => SHORT.test(fence.code)),
        summary: section(guide, `## ${page.summary}`).includes("`defineActor(factory)`"),
        helps: guide.includes(page.helps),
        // The two forms with no prefab, as the rest tuple of their arguments.
        signatures: [
          /\[factory: F, options\?: /.test(reference),
          /\[name: string, factory: F, options\?: /.test(reference),
        ],
        prefabOptional: prefabRow?.includes(page.optional) ?? false,
      };
    });

    expect(found).toEqual(
      PAGES.map((page) => ({
        page: page.guide,
        firstExample: true,
        basics: true,
        summary: true,
        helps: true,
        signatures: [true, true],
        prefabOptional: true,
      })),
    );
  });
});
