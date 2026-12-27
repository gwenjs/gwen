import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function lines(file: string): string[] {
  return readFileSync(path.join(repoRoot, file), "utf8").split("\n");
}

function hasHeading(file: string, heading: RegExp): boolean {
  return lines(file).some((line) => heading.test(line));
}

/** A file on one line, its comment stars dropped, so a sentence can wrap. */
function oneLine(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8").replace(/\n[ \t]*(\* ?)?/g, " ");
}

describe("entity id pages", () => {
  it("state id", () => {
    const runtime = "packages/core/src/actor/runtime";
    const pages = [
      ["docs/api/core.md", "`enter` and `exit` of a `useStates()` state still get the id"],
      [
        "docs/fr/api/core.md",
        "Les `enter` et `exit` d'un état `useStates()` reçoivent l'identifiant",
      ],
      ["docs/kit/custom-plugin.md", "it registers nothing and answers `false`"],
      ["docs/fr/kit/custom-plugin.md", "il n'enregistre rien et répond `false`"],
      [
        `${runtime}/actor-context.ts`,
        "`enter` and `exit` of a `useStates()` state still get the id",
      ],
      [`${runtime}/lifecycle.ts`, "registers nothing and answers `false`"],
    ] as const;
    const missing = pages.filter(([file, phrase]) => !oneLine(file).includes(phrase));
    expect(missing.map(([file]) => file)).toEqual([]);
  });

  it("English core page documents useEntityId(composable?), tryUseEntityId and the export", () => {
    const file = "docs/api/core.md";
    const all = lines(file);
    expect(hasHeading(file, /^#{2,4} useEntityId\(composable\?\)$/)).toBe(true);
    expect(hasHeading(file, /^#{2,4} tryUseEntityId\(\)$/)).toBe(true);
    const actorAt = all.findIndex((line) => line === "## `@gwenjs/core/actor`");
    expect(actorAt).toBeGreaterThanOrEqual(0);
    const exportsLine = all.slice(actorAt).find((line) => line.startsWith("**Exports:**"));
    expect(exportsLine).toContain("`tryUseEntityId`");
  });

  it("French core page documents useEntityId(composable?) and tryUseEntityId", () => {
    const file = "docs/fr/api/core.md";
    expect(hasHeading(file, /^#{2,4} useEntityId\(composable\?\)$/)).toBe(true);
    expect(hasHeading(file, /^#{2,4} tryUseEntityId\(\)$/)).toBe(true);
  });
});
