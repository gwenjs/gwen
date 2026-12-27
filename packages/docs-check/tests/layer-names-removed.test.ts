/** The layer registry is gone: no entry lists its names, no file says them, no page offers a layer. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const GUARD = "packages/docs-check/tests/layer-names-removed.test.ts";

/** A changelog tells what an old version had. */
const CHANGELOG = /(^|\/)CHANGELOG[^/]*$/;

const REMOVED = [
  "LayerRegistry",
  "LAYER_ALL",
  "LAYER_ERROR_CODES",
  "MAX_LAYERS",
  "LayerSelector",
  "Physics2DLayerDefinition",
];

/** The API pages, the guides and the READMEs of the physics packages. */
const PHYSICS_PAGE =
  /^(docs\/(fr\/)?(api\/physics[^/]*|physics\/[^/]+)|packages\/physics[^/]*\/README)\.md$/;

const OFFERS = [/`(layers?|mask)\??`/, /\blayer masks?\b|masques? de calques/i];

/** What says that a removed option is refused, or was removed. */
const REFUSALS = [
  "no `layer` and no `mask`",
  "ni `layer` ni `mask`",
  "No query takes `layer` or `mask`",
  "Aucune requête ne prend `layer` ni `mask`",
  "With both `groups` and `mask`, `groups` is used, as a `mask` is never read.",
  "Avec `groups` et `mask`, c'est `groups` qui est utilisé, car un `mask` n'est jamais lu.",
  "The `layers` option was removed.",
  "at path `layers`",
  "au chemin `layers`",
  "L'option `layers` a été retirée.",
  "The `layers` field was removed.",
  "Le champ `layers` a été retiré.",
  "`layers` (3D collider, compound collider, bulk static boxes, and spatial query bitmask) |",
  "`layers` (collider 3D, collider composé, boîtes statiques en masse et bitmask brut des requêtes spatiales) |",
  "3D config `layers` typed as a list of strings | removed.",
  "config 3D `layers` typé comme une liste de chaînes | retiré.",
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

/** The lines of a page that offer a layer or a mask, the refusals cut first. */
function offersOf(file: string): string[] {
  return read(file)
    .split("\n")
    .flatMap((line, at) => {
      const rest = REFUSALS.reduce((kept, sentence) => kept.replaceAll(sentence, ""), line);
      return OFFERS.some((pattern) => pattern.test(rest))
        ? [`${file}:${at + 1} ${line.slice(0, 80)}`]
        : [];
    });
}

/** The `description` of each physics package that offers a layer or a mask. */
function describedOffers(files: readonly string[]): string[] {
  return files
    .filter((file) => /^packages\/physics[^/]*\/package\.json$/.test(file))
    .flatMap((file) => {
      const manifest: { description?: string } = JSON.parse(read(file));
      const { description = "" } = manifest;
      return /\b(layers?|masks?)\b/i.test(description) ? [`${file} ${description}`] : [];
    });
}

describe("the layer registry is removed", () => {
  it("no physics entry lists a removed name", () => {
    const listed = ["physics-core", "physics2d", "physics3d"].flatMap((name) => {
      const snapshot: Record<string, { values: string[]; types: string[] }> = JSON.parse(
        read(`packages/${name}/public-api.snap.json`),
      );
      return Object.entries(snapshot).flatMap(([entry, { values, types }]) =>
        [...values, ...types]
          .filter((exported) => REMOVED.includes(exported))
          .map((exported) => `${name} ${entry} ${exported}`),
      );
    });
    expect(listed).toEqual([]);
  });

  it("no tracked file says a removed name", () => {
    const files = trackedFiles();
    expect(files).toContain(GUARD);
    const offenders = files.filter((file) => {
      if (file === GUARD || CHANGELOG.test(file)) return false;
      const text = read(file);
      return REMOVED.some((name) => text.includes(name));
    });
    expect(offenders).toEqual([]);
  });

  it("no physics page offers a layer or a mask", () => {
    const files = trackedFiles();
    const pages = files.filter((file) => PHYSICS_PAGE.test(file));
    expect(pages).toContain("docs/fr/api/physics2d.md");
    expect([...pages.flatMap(offersOf), ...describedOffers(files)]).toEqual([]);
  });
});
