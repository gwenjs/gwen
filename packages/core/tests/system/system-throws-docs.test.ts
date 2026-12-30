/** The systems page, in both languages, says what a factory that throws leaves behind. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The sentences of the "Setup vs Runtime" section of a page under `docs/`, code blocks left out. */
function sentences(page: string): string[] {
  const text = readFileSync(new URL(`../../../../docs/${page}`, import.meta.url), "utf8");
  const section = text.split(/^## /m).find((part) => part.startsWith("Setup vs Runtime")) ?? "";
  return section.replace(/```[\s\S]*?```/g, "").split(/(?<=\.)\s+/);
}

const saying = (page: string, words: readonly RegExp[]): string[] =>
  sentences(page).filter((sentence) => words.every((word) => word.test(sentence)));

describe("the systems pages", () => {
  it("both systems pages say what a throwing factory leaves", () => {
    expect({
      en: saying("essentials/systems.md", [/factory/, /throws/, /`onCleanup`/]).length,
      fr: saying("fr/essentials/systems.md", [/factory/, /lève/, /`onCleanup`/]).length,
    }).toEqual({ en: 1, fr: 1 });
  });
});
