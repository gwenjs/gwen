/**
 * The EN and FR docs of `gwen:prefab-name` and of the option that turns it off.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DOCS = fileURLToPath(new URL("../../../docs/", import.meta.url));

const read = (file: string): string => readFileSync(join(DOCS, file), "utf8");

describe("prefab-name docs", () => {
  it("EN and FR docs list the prefab-name unit and the disableNameInjection option", () => {
    for (const locale of ["", "fr/"]) {
      const rows = read(`${locale}advanced/build-pipeline.md`).split("\n");
      const actor = rows.findIndex((row) => row.startsWith("| `gwen:actor-name` |"));
      expect(rows[actor + 1], `${locale}build-pipeline.md`).toContain("| `gwen:prefab-name` |");

      const api = read(`${locale}api/vite.md`);
      expect(api, `${locale}api/vite.md`).toContain(
        "| `prefab.disableNameInjection` | `boolean` | `false` |",
      );
      const from = api.indexOf("interface GwenViteOptions {");
      expect(api.slice(from, api.indexOf("\n```", from)), `${locale}api/vite.md`).toContain(
        "  prefab?: {\n    disableNameInjection?: boolean\n  }\n",
      );
    }
  });
});
