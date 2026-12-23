/** @file The pages name the optional place of `spawn` and `acquire`. EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { runSnippet } from "../src/run.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const ACTORS = {
  en: "docs/essentials/actors.md",
  fr: "docs/fr/essentials/actors.md",
};
const POOL = { en: "docs/advanced/actor-pool.md", fr: "docs/fr/advanced/actor-pool.md" };
const PREFABS = { en: "docs/essentials/prefabs.md", fr: "docs/fr/essentials/prefabs.md" };
const API = { en: "docs/api/core.md", fr: "docs/fr/api/core.md" };

const ACTOR_SECTION = { en: "## Spawn at a place", fr: "## Générer à un emplacement" };
const POOL_SECTION = { en: "## Acquire at a place", fr: "## Acquérir à un emplacement" };

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

function flat(text: string): string {
  return text.replace(/\s+/g, " ");
}

/** The lines from `heading` to the next `## ` line. Empty when absent. */
function section(file: string, heading: string): string {
  const lines = read(file).split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return [heading, ...(end === -1 ? rest : rest.slice(0, end))].join("\n");
}

/** The API entry titled `title`, at any heading level, up to the next heading. */
function entry(file: string, title: string): string {
  const lines = read(file).split(/\r?\n/);
  const start = lines.findIndex((line) => line.replace(/^#+ /, "") === title);
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{2,4} /.test(line));
  return flat(rest.slice(0, end === -1 ? rest.length : end).join("\n"));
}

function missing(text: string, parts: readonly string[]): string[] {
  return parts.filter((part) => !text.includes(part));
}

function present(text: string, parts: readonly string[]): string[] {
  return parts.filter((part) => text.includes(part));
}

/** The ts fences of the new section of one page. */
function fencesOf(file: string, heading: string): Fence[] {
  return extractFences(section(file, heading), file).filter((fence) => fence.language === "ts");
}

async function runAll(fences: readonly Fence[]): Promise<void> {
  for (const fence of fences) await runSnippet(fence.code, fence.file, fence.line);
}

it("place: actors page shows both shapes", () => {
  const shapes = ["`spawn(props, place?)`", "`spawn(place?)`", "`spawn(undefined, place)`"];
  const fields = ["| `at` |", "| `rotation` |", "| `scale` |", "| `parent` |"];
  const en = flat(section(ACTORS.en, ACTOR_SECTION.en));
  const fr = flat(section(ACTORS.fr, ACTOR_SECTION.fr));
  expect({
    en: missing(en, [
      ...shapes,
      ...fields,
      "The place is written before the factory runs",
      "The place beats `set.at`, field by field.",
    ]),
    fr: missing(fr, [
      ...shapes,
      ...fields,
      "L'emplacement est écrit avant la factory",
      "L'emplacement l'emporte sur `set.at`, champ par champ.",
    ]),
    tables: [ACTORS.en, ACTORS.fr].flatMap((file) =>
      missing(flat(read(file)), [
        "| `spawn(props?, place?)` |",
        "| `handle.spawn(props?, place?)` |",
      ]),
    ),
  }).toEqual({ en: [], fr: [], tables: [] });
});

it("place: actors page says z is ignored on a 2D actor", () => {
  const row = (file: string, heading: string): string =>
    section(file, heading)
      .split("\n")
      .find((line) => line.startsWith("| `at` |")) ?? "";
  expect({
    en: missing(row(ACTORS.en, ACTOR_SECTION.en), [
      "`z` needs `set.at3d`",
      "On a 2D actor it is ignored",
      "a dev build warns once",
    ]),
    fr: missing(row(ACTORS.fr, ACTOR_SECTION.fr), [
      "`z` demande `set.at3d`",
      "Sur un acteur 2D, il est ignoré",
      "un build de dev avertit une fois",
    ]),
  }).toEqual({ en: [], fr: [] });
});

it("place: world pose under a parent", () => {
  expect({
    en: missing(flat(section(ACTORS.en, ACTOR_SECTION.en)), [
      "In a factory, `useTransform().world` is the world pose, also under a `parent`.",
    ]),
    fr: missing(flat(section(ACTORS.fr, ACTOR_SECTION.fr)), [
      "Dans une factory, `useTransform().world` est la pose monde, même sous un `parent`.",
    ]),
  }).toEqual({ en: [], fr: [] });
});

it("place: actors run fences assert the place", async () => {
  for (const [file, heading] of [
    [ACTORS.en, ACTOR_SECTION.en],
    [ACTORS.fr, ACTOR_SECTION.fr],
  ] as const) {
    const run = fencesOf(file, heading).filter((fence) => fence.tag === "run");
    const code = run.map((fence) => fence.code).join("\n");
    expect(
      missing(code, [
        "useTransform().world",
        "init: (_, set) =>",
        ".spawn({ at: [10, 20] })",
        ".spawn(undefined, { at: [30, 40] })",
        "assert.deepEqual(read, [[10, 20], [30, 40], [50, 60]])",
      ]),
      file,
    ).toEqual([]);
    await runAll(run);
  }
});

it("place: actors page states the misuses", () => {
  expect({
    en: missing(flat(section(ACTORS.en, ACTOR_SECTION.en)), [
      "A lone argument is the place only when the prefab has no `init`, the factory has no parameter and the object holds `SpawnPlace` fields only. Else it is the props.",
      "Add props to an actor later, and `spawn({ at })` becomes a type error: write `spawn(props, { at })`.",
      "Always wrap the call, as in `places.map((place) => handle.spawn(place))`.",
      "On a `spawn(place?)` handle, `places.map(handle.spawn)` compiles and ignores each place. On the other handles it is a type error.",
      "`spawnOnce()` takes no place.",
    ]),
    fr: missing(flat(section(ACTORS.fr, ACTOR_SECTION.fr)), [
      "Un argument seul n'est l'emplacement que si le prefab n'a pas d'`init`, la factory n'a aucun paramètre et l'objet ne porte que des champs de `SpawnPlace`. Sinon, ce sont les props.",
      "Ajoutez plus tard des props à un acteur, et `spawn({ at })` devient une erreur de type : écrivez `spawn(props, { at })`.",
      "Enveloppez toujours l'appel, comme dans `places.map((place) => handle.spawn(place))`.",
      "Sur une poignée `spawn(place?)`, `places.map(handle.spawn)` compile et ignore chaque emplacement. Sur les autres, c'est une erreur de type.",
      "`spawnOnce()` ne prend pas d'emplacement.",
    ]),
  }).toEqual({ en: [], fr: [] });
});

it("place: pool run fence asserts each bullet x", async () => {
  for (const [file, heading] of [
    [POOL.en, POOL_SECTION.en],
    [POOL.fr, POOL_SECTION.fr],
  ] as const) {
    const run = fencesOf(file, heading).filter((fence) => fence.tag === "run");
    const code = run.map((fence) => fence.code).join("\n");
    expect(code.split("const place = ").length - 1, file).toBe(1);
    expect(
      missing(code, [
        "const place = { at }",
        "place.at[0] = x",
        "pool.acquire(shot, place)",
        "assert.deepEqual(xs, [10, 20, 30])",
      ]),
      file,
    ).toEqual([]);
    await runAll(run);
  }
});

it("place: pool page states the limits", () => {
  expect({
    en: missing(flat(read(POOL.en)), [
      "The place is read during the call, so you can change the object after it.",
      "The `scale` and the `parent` of a place last one life.",
      "On the first `acquire()` of a slot, a `setParent` in the factory beats `place.parent`. On a reuse, `place.parent` replaces it. After a life with a place parent, a reuse without one makes a root: the factory does not run again. Use one or the other.",
      "On an `acquire(place?)` pool, `places.map(pool.acquire)` compiles and ignores each place. On the other pools, it is a type error.",
      "The alloc gate measures a place object that is reused and holds only `at`, with whole numbers, in 2D, on a prefab with no `init` and an actor with no callbacks. There, a reused actor adds no bytes.",
      "`onReset` reads the new pose: the `set.at` pose, under the place of this `acquire()`. The 2D local scale is back to 1, or to the scale of the place, so a scale set in the factory must be set again in `onReset`.",
    ]),
    fr: missing(flat(read(POOL.fr)), [
      "L'emplacement est lu pendant l'appel : vous pouvez changer l'objet ensuite.",
      "Le `scale` et le `parent` d'un emplacement durent une vie.",
      "Au premier `acquire()` d'un slot, un `setParent` dans la factory l'emporte sur `place.parent`. À la réutilisation, `place.parent` le remplace. Après une vie avec un parent d'emplacement, une réutilisation sans parent donne une racine : la factory ne se relance pas. Utilisez l'un ou l'autre.",
      "Sur un pool `acquire(place?)`, `places.map(pool.acquire)` compile et ignore chaque emplacement. Sur les autres pools, c'est une erreur de type.",
      "Le contrôle d'allocation mesure un objet d'emplacement réutilisé qui ne porte que `at`, en nombres entiers, en 2D, sur un prefab sans `init` et un acteur sans callback. Dans ce cas, un acteur réutilisé n'ajoute aucun octet.",
      "`onReset` lit la nouvelle pose : celle de `set.at`, sous l'emplacement de cet `acquire()`. L'échelle locale 2D revient à 1, ou à celle de l'emplacement : une échelle posée dans la factory doit être posée de nouveau dans `onReset`.",
    ]),
  }).toEqual({ en: [], fr: [] });
});

it("place: prefab pages name the places", () => {
  const en = flat(read(PREFABS.en));
  const fr = flat(read(PREFABS.fr));
  expect({
    en: missing(en, [
      "`spawn()` and the pool `acquire()` take one as their last argument, and follow the same rule.",
      "An actor `spawn` writes the pose before the actor factory, and `usePrefab().spawn` after the rows. On a reuse, `acquire` writes it before `onReset`.",
      "A place (`placeActor`, `placePrefab`, `useChildren().add`, `spawn`, `acquire`) sets the 3D transform",
      "`spawn(props, place?)` gives the props to the `init` of the prefab",
      "A prefab with no `init` takes only the place: `spawn(place?)`.",
      "On reuse, the scale is the `scale` of the place, else 1.",
      "| `handle.spawn(props, place?)` |",
    ]),
    fr: missing(fr, [
      "`spawn()` et l'`acquire()` d'un pool en prennent un en dernier argument, et suivent la même règle.",
      "Le `spawn` d'un acteur écrit la pose avant la factory de l'acteur, et `usePrefab().spawn` après les lignes. À la réutilisation, `acquire` l'écrit avant `onReset`.",
      "Un placement (`placeActor`, `placePrefab`, `useChildren().add`, `spawn`, `acquire`) règle le transform 3D",
      "`spawn(props, place?)` donne les props à l'`init` du prefab",
      "Un prefab sans `init` ne prend que l'emplacement : `spawn(place?)`.",
      "À la réutilisation, l'échelle est le `scale` de l'emplacement, sinon 1.",
      "| `handle.spawn(props, place?)` |",
    ]),
    oldEn: present(en, [
      "A prefab with no `init` takes no argument",
      "On reuse, the scale goes back to 1.",
      "| `handle.spawn(props)` |",
    ]),
    oldFr: present(fr, [
      "Un prefab sans `init` ne prend aucun argument",
      "À la réutilisation, l'échelle revient à 1.",
      "| `handle.spawn(props)` |",
    ]),
  }).toEqual({ en: [], fr: [], oldEn: [], oldFr: [] });
});

const ENTRIES = ["defineActor(prefab, factory)", "useActor(ActorDef)", "usePrefab(PrefabDef)"];

it("place: API pages give the place", () => {
  const without = (file: string): string[] =>
    ENTRIES.filter((title) => !entry(file, title).includes("`spawn(props, place?)`"));
  expect({
    en: without(API.en),
    fr: without(API.fr),
    oldEn: present(flat(read(API.en)), [
      "A prefab with no `init` takes no argument",
      "object with `spawn(props)`",
    ]),
    oldFr: present(flat(read(API.fr)), [
      "Un prefab sans `init` ne prend aucun argument",
      "objet avec `spawn(props)`",
    ]),
  }).toEqual({ en: [], fr: [], oldEn: [], oldFr: [] });
});

it("place: API pages state the rules", () => {
  const rules = (
    file: string,
    exported: string,
    bare: string,
    option: string,
    thrown: string,
  ): string[] => [
    ...missing(flat(read(file)), [exported]),
    ...missing(entry(file, "definePrefab(components, options?)"), [
      bare,
      option,
      "`usePrefab(P).spawn(props)`", // also pinned by core define-prefab.test.ts
    ]),
    ...missing(entry(file, "useActor(ActorDef)"), [thrown]),
  ];
  expect({
    en: rules(
      API.en,
      "`SpawnPlace` is a type exported by `@gwenjs/core` and `@gwenjs/core/actor`.",
      "An `init` that declares no props, own or of a base, types them `{} | null | undefined`",
      "An option other than `name` and `init` is a type error.",
      "`spawn()` also throws [`CORE:INVALID_PARENT`](/api/errors#core-invalid-parent) when the parent of the place cannot take the entity.",
    ),
    fr: rules(
      API.fr,
      "`SpawnPlace` est un type exporté par `@gwenjs/core` et `@gwenjs/core/actor`.",
      "Un `init` qui ne déclare aucune prop, le sien ou celui d'une base, les type `{} | null | undefined`",
      "Une option autre que `name` et `init` est une erreur de type.",
      "`spawn()` lève aussi [`CORE:INVALID_PARENT`](/fr/api/errors#core-invalid-parent) quand le parent de l'emplacement ne peut pas prendre l'entité.",
    ),
  }).toEqual({ en: [], fr: [] });
});

it("place: new fences compile and match", () => {
  const fences = (lang: "en" | "fr"): Fence[] => [
    ...fencesOf(ACTORS[lang], ACTOR_SECTION[lang]),
    ...fencesOf(POOL[lang], POOL_SECTION[lang]),
  ];
  const shape = (list: readonly Fence[]): string[] =>
    list.map((fence) => `${fence.tag}\n${fence.code}`);
  const en = fences("en");
  const fr = fences("fr");
  expect(en.length).toBeGreaterThanOrEqual(2);
  expect(en.filter((fence) => fence.tag !== "check" && fence.tag !== "run")).toEqual([]);
  expect(shape(fr)).toEqual(shape(en));
  expect(checkFences([...en, ...fr]).map((failure) => failure.message)).toEqual([]);
});
