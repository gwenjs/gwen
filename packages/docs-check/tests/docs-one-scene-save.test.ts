/** "Save and load": what the page says about a field added inside a nested object, run for real. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineStore, useSave, useStore, type SaveOptions } from "#gwen/store";
import { createRealEngine } from "@gwenjs/core/testing";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The store of the released game, then of the update: `stars` and `lives` are new. */
const Old = defineStore("run", () => ({ level: { name: "" } }));
const Run = defineStore("run", () => ({ level: { name: "", stars: 0 }, lives: 3 }));

const addStars: NonNullable<SaveOptions["migrate"]> = (_version, data) => {
  const run = data["run"];
  if (typeof run !== "object" || run === null || !("level" in run)) return { ...data };
  const level = run.level;
  if (typeof level !== "object" || level === null) return { ...data };
  return { ...data, run: { ...run, level: { stars: 0, ...level } } };
};

/** One engine over `texts`, disposed when `use` is done. */
async function game<T>(
  texts: Map<string, string>,
  options: SaveOptions,
  use: (
    read: <S extends object>(store: Parameters<typeof useStore<S>>[0]) => S,
    save: () => ReturnType<typeof useSave>,
  ) => Promise<T>,
): Promise<T> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 8 });
  try {
    handle.engine.provide("saveStorage", {
      read: async (key: string) => texts.get(key),
      write: async (key: string, text: string) => void texts.set(key, text),
      remove: async (key: string) => void texts.delete(key),
    });
    return await use(
      (store) => handle.engine.run(() => useStore(store)),
      () => handle.engine.run(() => useSave(options)),
    );
  } finally {
    await handle.dispose();
  }
}

/** The state of the update after it loads the save of the released game. */
async function loadOldSave(options: Omit<SaveOptions, "slot" | "stores">) {
  const texts = new Map<string, string>();
  await game(texts, { slot: "main", version: 1, stores: [Old] }, async (read, save) => {
    read(Old).level.name = "forest";
    await save().write();
  });
  return game(texts, { ...options, slot: "main", stores: [Run] }, async (read, save) => {
    const result = await save().load();
    return { result, state: structuredClone(read(Run)) };
  });
}

describe("save and load page: nested fields", () => {
  it("a nested field added since the save is missing after load, as the page says", async () => {
    expect(await loadOldSave({ version: 1 })).toStrictEqual({
      result: { ok: true },
      state: { level: { name: "forest" }, lives: 3 },
    });
    expect(await loadOldSave({ version: 2, migrate: addStars })).toStrictEqual({
      result: { ok: true },
      state: { level: { stars: 0, name: "forest" }, lives: 3 },
    });

    const pages = [
      {
        file: "docs/essentials/save-and-load.md",
        words: ["A field added since the save", "nested object is missing after `load()`"],
        link: "](#update-your-game)",
      },
      {
        file: "docs/fr/essentials/save-and-load.md",
        words: ["Un champ ajouté depuis la sauvegarde", "objet imbriqué manque après `load()`"],
        link: "](#mettre-a-jour-votre-jeu)",
      },
    ];
    for (const { file, words, link } of pages) {
      const page = readFileSync(path.join(repoRoot, file), "utf8");
      const line = page.split("\n").find((found) => found.includes(words[0] ?? "")) ?? "";
      for (const word of [...words, "`migrate`", link]) {
        expect([file, word, line.includes(word)]).toEqual([file, word, true]);
      }
    }
  });
});
