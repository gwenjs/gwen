/** @file The prefab guide and the core API page document `set.at3d`. EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function lines(file: string): string[] {
  return readFileSync(path.join(repoRoot, file), "utf8").split(/\r?\n/);
}

/** The `###` part of the `set.at` section, up to the next `## ` heading. Empty when absent. */
function subsection(file: string, section: string, next: string): string {
  const all = lines(file);
  const inside = all.slice(all.indexOf(section), all.indexOf(next));
  const start = inside.findIndex((line) => line.startsWith("### "));
  return start === -1 ? "" : inside.slice(start).join("\n");
}

const en = (): string =>
  subsection("docs/essentials/prefabs.md", "## Start position with `set.at`", "## Spawn Overrides");
const fr = (): string =>
  subsection(
    "docs/fr/essentials/prefabs.md",
    "## Position de départ avec `set.at`",
    "## Surcharges de spawn",
  );

/** The first line starting with `label` in the `entry` of an API page. */
function apiLine(
  file: string,
  label: string,
  entry = "definePrefab(components, options?)",
): string {
  const all = lines(file);
  const start = all.findIndex((line) => line.replace(/^#+ /, "") === entry);
  return (start === -1 ? [] : all.slice(start)).find((line) => line.startsWith(label)) ?? "";
}

function tsFences(text: string, file: string): Fence[] {
  return extractFences(text, file).filter((fence) => fence.language === "ts");
}

it("at3d guide gives the signature and the quaternion", () => {
  expect({
    en: en().includes(
      "`set.at3d(x, y, z, rotation?)` gives an actor its start pose on a 3D engine. `rotation` is a unit quaternion `{ x, y, z, w }`. It is the identity when you leave it out.",
    ),
    fr: fr().includes(
      "`set.at3d(x, y, z, rotation?)` donne à un acteur sa pose de départ sur un moteur 3D. `rotation` est un quaternion unitaire `{ x, y, z, w }`. C'est l'identité si vous ne le donnez pas.",
    ),
  }).toEqual({ en: true, fr: true });
});

it("at3d guide says the factory reads the 3D transform", () => {
  expect({
    en: en().includes(
      "The 3D transform is written before the factory runs, so the factory reads it with `useTransform3D()`",
    ),
    fr: fr().includes(
      "Le transform 3D est écrit avant la fabrique, donc la fabrique le lit avec `useTransform3D()`",
    ),
  }).toEqual({ en: true, fr: true });
});

it("at3d guide holds the same checked crate fence in EN and FR", () => {
  const english = tsFences(en(), "docs/essentials/prefabs.md");
  const french = tsFences(fr(), "docs/fr/essentials/prefabs.md");
  const code = english[0]?.code ?? "";
  expect({
    tags: english.map((fence) => fence.tag),
    crate: code.includes("CrateActor"),
    at3d: code.includes("set.at3d("),
    reads: code.includes("useTransform3D()"),
    french: french.map((fence) => fence.code),
  }).toEqual({ tags: ["check"], crate: true, at3d: true, reads: true, french: [code] });
});

it("at3d guide says the last pose call wins", () => {
  expect({
    en: en().includes("If `init` calls both `set.at` and `set.at3d`, the last call wins."),
    fr: fr().includes("Si `init` appelle `set.at` et `set.at3d`, le dernier appel l'emporte."),
  }).toEqual({ en: true, fr: true });
});

it("at3d guide says a pool applies the pose at the place scale, else 1", () => {
  expect({
    en: en().includes(
      "An actor pool applies `set.at3d` when it creates an instance and when it reuses one. On reuse, the scale is the `scale` of the place, else 1.",
    ),
    fr: fr().includes(
      "Un pool d'acteurs applique `set.at3d` quand il crée une instance et quand il la réutilise. À la réutilisation, l'échelle est le `scale` de l'emplacement, sinon 1.",
    ),
  }).toEqual({ en: true, fr: true });
});

it("at3d guide links the physics2d error and says nothing is created", () => {
  expect({
    en: en().includes(
      "On a physics2d engine, `set.at3d` throws [`CORE:SPAWN_POSE_3D_UNAVAILABLE`](/api/errors#core-spawn-pose-3d-unavailable) and nothing is created.",
    ),
    fr: fr().includes(
      "Sur un moteur physics2d, `set.at3d` lève [`CORE:SPAWN_POSE_3D_UNAVAILABLE`](/fr/api/errors#core-spawn-pose-3d-unavailable) et rien n'est créé.",
    ),
  }).toEqual({ en: true, fr: true });
});

it("at3d guide says the third number of set.at is an angle", () => {
  expect({
    en: en().includes("The third number of `set.at` is an angle, never z."),
    fr: fr().includes("Le troisième nombre de `set.at` est un angle, jamais z."),
  }).toEqual({ en: true, fr: true });
});

it("at3d API description names set.at3d", () => {
  expect({
    en: apiLine("docs/api/core.md", "**Description.**").includes(
      "`set.at3d(x, y, z, rotation?)` gives a 3D start pose instead, with a unit quaternion as rotation (identity by default), and of `set.at` and `set.at3d` the last call wins.",
    ),
    fr: apiLine("docs/fr/api/core.md", "**Description.**").includes(
      "`set.at3d(x, y, z, rotation?)` donne à la place une pose de départ 3D, avec un quaternion unitaire comme rotation (identité par défaut), et entre `set.at` et `set.at3d` le dernier appel l'emporte.",
    ),
  }).toEqual({ en: true, fr: true });
});

it("at3d API throws line names the 3D pose code", () => {
  expect({
    en: apiLine("docs/api/core.md", "**Throws:**").includes(
      "`CORE:SPAWN_POSE_3D_UNAVAILABLE` when `set.at3d` runs on a physics2d engine",
    ),
    fr: apiLine("docs/fr/api/core.md", "**Lève:**").includes(
      "`CORE:SPAWN_POSE_3D_UNAVAILABLE` quand `set.at3d` s'exécute sur un moteur physics2d",
    ),
  }).toEqual({ en: true, fr: true });
});

it("at3d guide says how a place sets the 3D transform", () => {
  expect({
    en: en().includes(
      "A place (`placeActor`, `placePrefab`, `useChildren().add`, `spawn`, `acquire`) sets the 3D transform of a `set.at3d` prefab. `at` takes `[x, y, z]`; with `[x, y]`, `z` is 0, not the one of `set.at3d`. `rotation` is an angle about z. `scale` and `parent` apply too. Each option you give wins over `set.at3d`, field by field. The parent must have a 3D transform: `set.at` and `placeGroup` give only a 2D one, so such a parent throws [`CORE:INVALID_PARENT`](/api/errors#core-invalid-parent).",
    ),
    fr: fr().includes(
      "Un placement (`placeActor`, `placePrefab`, `useChildren().add`, `spawn`, `acquire`) règle le transform 3D d'un prefab `set.at3d`. `at` prend `[x, y, z]` ; avec `[x, y]`, `z` vaut 0, pas celui de `set.at3d`. `rotation` est un angle autour de z. `scale` et `parent` s'appliquent aussi. Chaque option donnée l'emporte sur `set.at3d`, champ par champ. Le parent doit avoir un transform 3D : `set.at` et `placeGroup` ne donnent qu'un transform 2D, donc un tel parent lève [`CORE:INVALID_PARENT`](/fr/api/errors#core-invalid-parent).",
    ),
  }).toEqual({ en: true, fr: true });
});

it("layouts guide says the 3D moveTo", () => {
  const rows = (file: string): string[] =>
    lines(file).filter(
      (line) => line.startsWith("| `handle.moveTo(") || line.startsWith("| `at` |"),
    );
  expect({
    en: rows("docs/essentials/layouts.md"),
    fr: rows("docs/fr/essentials/layouts.md"),
  }).toEqual({
    en: [
      "| `handle.moveTo([x, y])` | Set the entity's local position. On a `set.at3d` actor, `moveTo([x, y, z])`: `z` is 0 when you leave it out |",
      "| `at` | `[x, y]` or `[x, y, z]` | Local position, in world units. Default: the `set.at` position, else `[0, 0]`. On a `set.at3d` actor, the default is the `set.at3d` position, and `z` is 0 when you give `[x, y]` |",
      "| `handle.moveTo([x, y])` | Set the entity's local position (`[x, y, z]` in 3D) |",
    ],
    fr: [
      "| `handle.moveTo([x, y])` | Fixer la position locale de l'entité. Sur un acteur `set.at3d`, `moveTo([x, y, z])` : `z` vaut 0 si vous ne le donnez pas |",
      "| `at` | `[x, y]` ou `[x, y, z]` | Position locale, en unités monde. Défaut : la position de `set.at`, sinon `[0, 0]`. Sur un acteur `set.at3d`, le défaut est la position de `set.at3d`, et `z` vaut 0 avec `[x, y]` |",
      "| `handle.moveTo([x, y])` | Fixer la position locale de l'entité (`[x, y, z]` en 3D) |",
    ],
  });
});

it("placePrefab throws line names the init codes", () => {
  const entry = "placePrefab(prefabDef, options?)";
  const en = apiLine("docs/api/core.md", "**Throws:**", entry);
  const french = apiLine("docs/fr/api/core.md", "**Lève:**", entry);
  const codes = [
    "`CORE:PREFAB_SET_UNKNOWN_COMPONENT`",
    "`CORE:PREFAB_INIT_ASYNC`",
    "`CORE:SPAWN_POSE_3D_UNAVAILABLE`",
  ];
  expect({
    en: codes.filter((code) => !en.includes(code)),
    fr: codes.filter((code) => !french.includes(code)),
  }).toEqual({ en: [], fr: [] });
});
