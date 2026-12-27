/** `defineLayers` is gone from every tracked file, and the physics pages offer no layer filter. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const GUARD = "packages/docs-check/tests/define-layers-removed.test.ts";

/** A changelog tells what an old version had. */
const CHANGELOG = /(^|\/)CHANGELOG[^/]*$/;

const PAGES = [
  ...["physics3d", "physics-core", "vite"].flatMap((page) => [
    `docs/api/${page}.md`,
    `docs/fr/api/${page}.md`,
  ]),
  ...["physics-core", "physics2d", "physics3d"].map((name) => `packages/${name}/README.md`),
];

/** The 2D API pages only lose their section: their collider fields are not read here. */
const PAGES_2D = ["docs/api/physics2d.md", "docs/fr/api/physics2d.md"];

const HEADING = /^#+ .*\b(Layers|Calques|Couches)\b/i;

const OFFERS = [
  /`(layer|mask)\??`/,
  HEADING,
  /layer masks?|masques? de calques/i,
  /named layers?|layers? nommés?/i,
  /Layers\.player/,
];

/** The sentences that say there is no such option. */
const ABSENT = [
  "no `layer` and no `mask`",
  "ni `layer` ni `mask`",
  "No query takes `layer` or `mask`",
  "Aucune requête ne prend `layer` ni `mask`",
  "With both `groups` and `mask`, `groups` is used, as a `mask` is never read.",
  "Avec `groups` et `mask`, c'est `groups` qui est utilisé, car un `mask` n'est jamais lu.",
];

const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

function trackedFiles(): string[] {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const listing = execFileSync("git", ["ls-files", "-z"], {
    cwd: repoRoot,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  // A file deleted and not yet staged is still listed.
  return listing.split("\0").filter((file) => file !== "" && existsSync(path.join(repoRoot, file)));
}

/** The lines of `file` that one of `patterns` matches, the absence sentences cut first. */
function linesMatching(file: string, patterns: readonly RegExp[]): string[] {
  return read(file)
    .split("\n")
    .flatMap((line, at) => {
      const rest = ABSENT.reduce((kept, sentence) => kept.replaceAll(sentence, ""), line);
      return patterns.some((pattern) => pattern.test(rest))
        ? [`${file}:${at + 1} ${line.slice(0, 80)}`]
        : [];
    });
}

/** What the migration row of the old layer options says to write now. */
const MIGRATED = [
  {
    file: "docs/api/physics-core.md",
    cell: "`group`, a group of `defineCollisions`, on a collider; `groups`, a group or a list of them, on a spatial query",
  },
  {
    file: "docs/fr/api/physics-core.md",
    cell: "`group`, un groupe de `defineCollisions`, sur un collider ; `groups`, un groupe ou une liste de groupes, sur une requête spatiale",
  },
];

describe("defineLayers is removed", () => {
  it("the layers migration row sends a query to groups", () => {
    const cells = MIGRATED.map(({ file }) =>
      read(file)
        .split("\n")
        .find((line) => line.includes("`membershipLayers`"))
        ?.split("|")
        .at(-2)
        ?.trim(),
    );
    expect(cells).toEqual(MIGRATED.map(({ cell }) => cell));
  });

  it("no tracked file says defineLayers", () => {
    const files = trackedFiles();
    expect(files).toContain(GUARD);
    const offenders = files.filter(
      (file) => file !== GUARD && !CHANGELOG.test(file) && read(file).includes("defineLayers"),
    );
    expect(offenders).toEqual([]);
  });

  it("physics pages offer no layer or mask filter", () => {
    expect([
      ...PAGES.flatMap((file) => linesMatching(file, OFFERS)),
      ...PAGES_2D.flatMap((file) => linesMatching(file, [HEADING])),
    ]).toEqual([]);
  });
});
