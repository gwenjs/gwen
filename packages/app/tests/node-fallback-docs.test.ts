/** The kit page says what a linked or local kit in `.ts` can write. */

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const page = (path: string): string =>
  readFileSync(new URL(`../../../docs/${path}`, import.meta.url), "utf8");

it("linked kit page", () => {
  for (const path of ["kit/custom-module.md", "fr/kit/custom-module.md"]) {
    const text = page(path);
    expect(text, path).toContain("`import type`");
    expect(text, path).toContain("`require`");
    expect(text, path).toContain('`"type": "module"`');
    expect(text, path).toContain("`MODULE_TYPELESS_PACKAGE_JSON`");
    expect(text, path).toMatch(/`validate`.+`features`.+`setup`/);
    expect(text, path).toMatch(/`gwen dev`/);
  }
});
