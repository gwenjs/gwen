/** @file Traits in the actors page and the core API page, EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const NAMES = ["defineTrait", "useTrait", "useTraitOf"];
const ENTRIES = ["defineTrait(name)", "useTrait(trait, impl)", "useTraitOf(trait)"];

const LANGS = [
  {
    root: "docs",
    level: "####",
    lookup: "## Find the actor of an entity",
    traits: "## Traits",
    link: "](/physics/physics2d-composables#collision-groups)",
    // The list of exports of the English page.
    listed: (name: string): RegExp => new RegExp(`^\\*\\*Exports:\\*\\*.*\`${name}\``, "m"),
  },
  {
    root: "docs/fr",
    level: "###",
    lookup: "## Trouver l'acteur d'une entité",
    traits: "## Les traits",
    link: "](/fr/physics/physics2d-composables#groupes-de-collision)",
    // The French page lists its exports in its usage fence.
    listed: (name: string): RegExp => new RegExp(`^ {2}${name},$`, "m"),
  },
] as const;

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

it("trait docs EN and FR", () => {
  const missing: string[] = [];
  const need = (ok: boolean, what: string): void => void (ok || missing.push(what));

  for (const { root, level, lookup, traits, link, listed } of LANGS) {
    const guide = `${root}/essentials/actors.md`;
    const page = read(guide);
    const headings = page.split(/\r?\n/).filter((line) => line.startsWith("## "));
    need(headings[headings.indexOf(lookup) + 1] === traits, `${guide}: no "${traits}" section`);
    const section = page.split(`\n${traits}\n`)[1]?.split("\n## ")[0] ?? "";
    const examples = extractFences(section, guide).filter((fence) => fence.tag === "check");
    const parts = ["defineTrait<", "useTrait(", "useTraitOf(", "onContact("];
    need(
      examples.some((fence) => parts.every((part) => fence.code.includes(part))),
      `${guide}: no checked example`,
    );
    for (const failure of checkFences(examples)) missing.push(failure.message);
    need(section.includes("`useActorLookup`"), `${guide}: does not say when to use the lookup`);
    need(
      section.includes("`linkGroups`") && section.includes(link),
      `${guide}: no linkGroups link`,
    );
    for (const entry of ENTRIES) {
      need(page.includes(`\n| \`${entry}\` |`), `${guide}: no summary row for ${entry}`);
    }

    const api = `${root}/api/core.md`;
    const reference = read(api);
    for (const entry of ENTRIES) {
      need(reference.includes(`\n${level} ${entry}\n`), `${api}: no ${entry} section`);
    }
    for (const name of NAMES) {
      need(listed(name).test(reference), `${api}: ${name} is not in the export list`);
    }
  }

  expect(missing).toEqual([]);
});
