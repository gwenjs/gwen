import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  { lang: "EN", file: "docs/guide/browser-support.md", noSimd: "The `light` build needs no SIMD." },
  {
    lang: "FR",
    file: "docs/fr/guide/browser-support.md",
    noSimd: "Le build `light` n'a pas besoin de SIMD.",
  },
];

describe("browser support pages", () => {
  it("browser support EN and FR name Chrome 91, Firefox 89 and Safari 16.4 and the SIMD reason", () => {
    for (const { lang, file, noSimd } of PAGES) {
      const text = readFileSync(path.join(repoRoot, file), "utf8");
      for (const token of [
        "Chrome 91+",
        "Firefox 89+",
        "Safari 16.4+",
        "simd128",
        "`physics2d`",
        "`physics3d`",
        noSimd,
        "wasm-unsafe-eval",
      ]) {
        expect(text, `${lang} page does not hold ${token}`).toContain(token);
      }
    }
  });
});
