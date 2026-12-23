/** @file The actors pages state what an optional or default factory parameter does. EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { runSnippet } from "../src/run.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  {
    file: "docs/essentials/actors.md",
    heading: "## Spawn at a place",
    limit:
      "A parameter with a default value does not count: `factory.length` is 0. On `(p: { scale?: number } = {})`, `spawn({ scale: 2 })` compiles, but the object is read as the place: the factory gets `{}` and the entity is scaled by 2. `(p?: { scale?: number })` avoids it: the object is then the props.",
    row: "optional or has a default value",
    alone: "place alone `spawn(undefined, place)`",
  },
  {
    file: "docs/fr/essentials/actors.md",
    heading: "## Générer à un emplacement",
    limit:
      "Un paramètre avec une valeur par défaut ne compte pas : `factory.length` vaut 0. Sur `(p: { scale?: number } = {})`, `spawn({ scale: 2 })` compile, mais l'objet est lu comme l'emplacement : la factory reçoit `{}` et l'entité est agrandie 2 fois. `(p?: { scale?: number })` l'évite : l'objet est alors les props.",
    row: "facultatif ou a une valeur par défaut",
    alone: "emplacement seul `spawn(undefined, place)`",
  },
];

/** The lines from `heading` to the next `## ` line. Empty when absent. */
function section(file: string, heading: string): string {
  const lines = readFileSync(path.join(repoRoot, file), "utf8").split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return [heading, ...(end === -1 ? rest : rest.slice(0, end))].join("\n");
}

it("optional props: the actors pages run the default value limit", async () => {
  const fences = PAGES.flatMap(({ file, heading, limit }) => {
    const text = section(file, heading);
    const at = text.indexOf(limit);
    expect(at, `${file}: limit paragraph`).toBeGreaterThanOrEqual(0);
    const [fence] = extractFences(text.slice(at), file);
    expect(fence?.tag, `${file}: fence after the limit paragraph`).toBe("run");
    return fence ?? [];
  });
  const [code, twin] = fences.map((fence) => fence.code);
  expect(twin).toBe(code);
  const asserts = [
    "(p: { scale?: number } = {})",
    "parent: { entityId }",
    "at: [5, 0]",
    "assert.deepEqual(got, {})",
    "assert.equal(childX(), 10)",
    "assert.deepEqual(kept, { scale: 2 })",
  ];
  expect(asserts.filter((part) => !code?.includes(part))).toEqual([]);
  expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  for (const fence of fences) await runSnippet(fence.code, fence.file, fence.line);
});

it("optional props: the actors pages give the row and the call", () => {
  const rows = PAGES.map(({ file, heading, row, alone }) =>
    section(file, heading)
      .split("\n")
      .filter((line) => line.startsWith("|") && line.includes(row))
      .map((line) => ["`spawn(props?, place?)`", alone].filter((part) => line.includes(part))),
  );
  expect(rows).toEqual(PAGES.map(({ alone }) => [["`spawn(props?, place?)`", alone]]));
});
