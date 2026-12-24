/** The `@gwenjs/core/store` entry: its `exports` key, its two names, their auto-imports. */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AutoImport, GwenKit } from "@gwenjs/schema";

import sceneModule from "../../src/scene/module.js";
import { loadModule } from "../zones/zone-support.js";

const manifestFile = fileURLToPath(new URL("../../package.json", import.meta.url));

function isKit(value: object): value is GwenKit {
  return "options" in value;
}

describe("store entry", () => {
  it("core exports ./store", async () => {
    const manifest: { exports: Record<string, unknown> } = JSON.parse(
      readFileSync(manifestFile, "utf8"),
    );
    expect(manifest.exports["./store"]).toEqual({
      types: "./dist/store-entry.d.ts",
      import: "./dist/store-entry.js",
    });

    const viaPackage = await loadModule("@gwenjs/core/store");
    const viaAlias = await loadModule("#gwen/store");
    for (const name of ["defineStore", "useStore"]) {
      expect(typeof viaPackage[name], name).toBe("function");
      // One function, whichever id reaches it.
      expect(viaAlias[name]).toBe(viaPackage[name]);
    }
  });

  it("the scene module auto-imports the store", async () => {
    const stored: AutoImport[] = [];
    // A kit that stores the auto-imports, as in `composable-surface.test.ts`.
    const kit = { options: {}, addAutoImports: (rows: AutoImport[]) => stored.push(...rows) };
    if (!isKit(kit)) return expect.fail("no kit");
    await sceneModule.setup({}, kit);

    expect(stored.filter((row) => row.from === "@gwenjs/core/store")).toEqual([
      { name: "defineStore", from: "@gwenjs/core/store" },
      { name: "useStore", from: "@gwenjs/core/store" },
    ]);
  });
});
