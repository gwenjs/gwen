import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  { lang: "EN", file: "docs/rendering/screen.md", start: "`BrowserSizeProvider` reports" },
  { lang: "FR", file: "docs/fr/rendering/screen.md", start: "`BrowserSizeProvider` renvoie" },
];

describe("screen page, BrowserSizeProvider", () => {
  it("the BrowserSizeProvider paragraph says subscribe reports the client size and html follows window resize, in EN and FR", () => {
    for (const { lang, file, start } of PAGES) {
      const text = readFileSync(path.join(repoRoot, file), "utf8");
      const from = text.indexOf(start);
      expect(from, `${lang} page has no paragraph starting with ${start}`).toBeGreaterThanOrEqual(
        0,
      );
      const end = text.indexOf("\n\n", from);
      const paragraph = text.slice(from, end === -1 ? undefined : end);
      for (const token of ["clientWidth", "clientHeight", "window", "resize"]) {
        expect(paragraph, `${lang} paragraph does not hold ${token}`).toContain(token);
      }
      expect(
        paragraph.includes("document.documentElement") || paragraph.includes("<html>"),
        `${lang} paragraph names neither document.documentElement nor <html>`,
      ).toBe(true);
    }
  });
});
