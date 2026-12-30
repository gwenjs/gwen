/**
 * The EN and FR errors pages say what installs a package for `VITE:MODULE_NOT_LISTED`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DOCS = fileURLToPath(new URL("../../../docs/", import.meta.url));

/** The sentences of the entry of `VITE:MODULE_NOT_LISTED` in the errors page of `locale`. */
function sentences(locale: string): string[] {
  const page = readFileSync(join(DOCS, locale, "api/errors.md"), "utf8");
  const entry = page.split("### VITE:MODULE_NOT_LISTED ")[1]?.split("\n### ")[0] ?? "";
  return entry.split(/(?<=\.)\s+/);
}

describe("unlisted-module docs", () => {
  it("both pages name the plugin folder", () => {
    for (const locale of ["", "fr"]) {
      const both = sentences(locale).filter(
        (sentence) =>
          sentence.includes("`localPluginsDir`") && sentence.includes("`logger.providers`"),
      );
      expect(both, `${locale || "en"} errors.md`).toHaveLength(1);
    }
  });
});
