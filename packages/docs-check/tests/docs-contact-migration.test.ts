import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function text(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

/** The lines of the `## Migration` section of `page`, up to the next `## ` heading. */
function migrationLines(page: string): string[] {
  const lines = page.split("\n");
  const start = lines.indexOf("## Migration");
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return end === -1 ? rest : rest.slice(0, end);
}

/** What one behaviour change row must hold. */
interface Row {
  readonly name: string;
  readonly holds: readonly string[];
}

function missingFrom(rel: string, rows: readonly Row[]): string[] {
  const lines = migrationLines(text(rel));
  expect(lines.length, `${rel} has a "## Migration" section`).toBeGreaterThan(0);
  const missing: string[] = [];
  for (const row of rows) {
    const found = lines.some((line) => row.holds.every((words) => line.includes(words)));
    if (!found) missing.push(`${rel}: no row for ${row.name}`);
  }
  return missing;
}

const EN: readonly Row[] = [
  {
    name: "2D onContact outside an actor",
    holds: [
      "`onContact` (2D)",
      "outside an actor",
      "`CORE:OUTSIDE_ACTOR_CONTEXT`",
      "every contact",
    ],
  },
  {
    name: "3D onContact inside an actor",
    holds: ["`onContact` (3D)", "inside an actor", "that actor", "`entityId`"],
  },
];

const FR: readonly Row[] = [
  {
    name: "2D onContact hors d'un acteur",
    holds: [
      "`onContact` (2D)",
      "hors d'un acteur",
      "`CORE:OUTSIDE_ACTOR_CONTEXT`",
      "tous les contacts",
    ],
  },
  {
    name: "3D onContact dans un acteur",
    holds: ["`onContact` (3D)", "dans un acteur", "cet acteur", "`entityId`"],
  },
];

describe("physics-core contact migration", () => {
  it("Migration names both onContact behaviour changes, EN and FR", () => {
    const missing = [
      ...missingFrom("docs/api/physics-core.md", EN),
      ...missingFrom("docs/fr/api/physics-core.md", FR),
    ];
    expect({ missing }).toEqual({ missing: [] });
  });
});
