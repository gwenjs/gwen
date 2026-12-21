import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function page(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
}

/** The entry of `code` on an errors page: from its heading to the next heading. */
function entry(file: string, code: string): string {
  const text = page(file);
  const from = text.indexOf(`### ${code} {#`);
  if (from === -1) return "";
  const next = text.indexOf(" ### ", from + 1);
  return text.slice(from, next === -1 ? undefined : next);
}

const SPAWN_EN =
  "A scene factory must not call `spawn()` or `spawnOnce()` of a `useActor()` handle: it throws `CORE:SCENE_SPAWN_IN_FACTORY`. Spawn from `onEnter`.";
const SPAWN_FR =
  "Une fabrique de scène ne doit pas appeler `spawn()` ni `spawnOnce()` d'une poignée `useActor()` : elle lève `CORE:SCENE_SPAWN_IN_FACTORY`. Faites le spawn dans `onEnter`.";
const CREATE_EN =
  "The same rule refuses `acquire()` of a pool, `load()` of a layout and a `useLayout()` that loads at once: create actors and layouts from `onEnter`.";
const CREATE_FR =
  "La même règle refuse `acquire()` d'un pool, `load()` d'un layout et un `useLayout()` qui charge aussitôt : créez acteurs et layouts dans `onEnter`.";

describe("docs of the actor creation in a scene factory", () => {
  it("the errors pages list acquire, useLayout and onEnter in EN and FR", () => {
    const tokens = ["`acquire()`", "`useLayout`", "`onEnter`"];
    const listed = (file: string): boolean[] => {
      const text = entry(file, "CORE:SCENE_SPAWN_IN_FACTORY");
      return tokens.map((token) => text.includes(token));
    };
    expect({
      en: listed("docs/api/errors.md"),
      fr: listed("docs/fr/api/errors.md"),
    }).toEqual({ en: [true, true, true], fr: [true, true, true] });
  });

  it("scenes and actors pages list the three refused calls in EN and FR", () => {
    const found = (file: string, spawn: string, create: string): boolean[] => {
      const text = page(file);
      return [text.includes(spawn), text.includes(create)];
    };
    expect({
      scenesEn: found("docs/essentials/scenes.md", SPAWN_EN, CREATE_EN),
      scenesFr: found("docs/fr/essentials/scenes.md", SPAWN_FR, CREATE_FR),
      actorsEn: found("docs/essentials/actors.md", SPAWN_EN, CREATE_EN),
      actorsFr: found("docs/fr/essentials/actors.md", SPAWN_FR, CREATE_FR),
    }).toEqual({
      scenesEn: [true, true],
      scenesFr: [true, true],
      actorsEn: [true, true],
      actorsFr: [true, true],
    });
  });
});
