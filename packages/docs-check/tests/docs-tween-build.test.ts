import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const textOf = (file: string): string =>
  readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");

describe("tween page — build", () => {
  it("the tween page says when the runtime ships", () => {
    const pages = [
      ["docs/advanced/tween.md", "](/advanced/build-flags)"],
      ["docs/fr/advanced/tween.md", "](/fr/advanced/build-flags)"],
    ] as const;
    for (const [file, link] of pages) {
      const paragraph =
        textOf(file)
          .split("\n")
          .find((line) => line.includes("`features: { tweens: true }`")) ?? "";
      for (const text of [
        "`useTween`",
        "`useSequence`",
        "`tween:manager`",
        "`modules`",
        "`features: { tweens: false }`",
        link,
      ]) {
        expect([file, paragraph]).toEqual([file, expect.stringContaining(text)]);
      }
    }
  });
});
