import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { AutoImport, GwenKit } from "@gwenjs/schema";

import { GwenScope } from "../../src/context/scope.js";
import sceneModule from "../../src/scene/module.js";
import { boot, stopEngines } from "../scene/support/scene-nav-harness.js";
import { loadModule } from "../zones/zone-support.js";

const manifestFile = fileURLToPath(new URL("../../package.json", import.meta.url));

type Seam = typeof import("../../src/scene/runtime/store-seam.js");
type Store = typeof import("../../src/store-entry.js");

afterEach(stopEngines);

function isSeam(value: object): value is Seam {
  return "sceneDev" in value;
}

function isStore(value: object): value is Store {
  return "defineStore" in value && "useStore" in value;
}

/** The files of the scene runtime and the dev install: none of them may name the store. */
function storeImporters(): string[] {
  const src = new URL("../../src/", import.meta.url);
  const runtime = readdirSync(new URL("scene/runtime/", src)).map(
    (name) => `scene/runtime/${name}`,
  );
  return [...runtime, "dev-install.ts"].filter((file) =>
    /(?:from|import)\s*\(?\s*["'][^"']*(?:\.\.\/store|scene\/store|store-entry)/.test(
      readFileSync(new URL(file, src), "utf8"),
    ),
  );
}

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
      expect(viaAlias[name]).toBe(viaPackage[name]);
    }
  });

  it("auto-imports useSave", async () => {
    const stored: AutoImport[] = [];
    const kit = { options: {}, addAutoImports: (rows: AutoImport[]) => stored.push(...rows) };
    if (!isKit(kit)) return expect.fail("no kit");
    await sceneModule.setup({}, kit);

    expect(stored.filter((row) => row.from === "@gwenjs/core/store")).toEqual([
      { name: "defineStore", from: "@gwenjs/core/store" },
      { name: "useStore", from: "@gwenjs/core/store" },
      { name: "useSave", from: "@gwenjs/core/store" },
    ]);
  });

  it("the store alone plugs into the scene runtime seam", async () => {
    const seam = await loadModule("../../src/scene/runtime/store-seam.js");
    if (!isSeam(seam)) return expect.fail("the scene runtime has no dev seam");
    const store = await loadModule("../../src/store-entry.js");
    if (!isStore(store)) return expect.fail("no store entry");
    const Run = store.defineStore("run", () => ({ score: 0 }), { scope: "scene" });
    const engine = await boot();
    const scene = () => new GwenScope(engine, { type: "scene" });
    const [old, next] = [scene(), scene()];
    const read = (scope: GwenScope) => engine.run(() => scope.run(() => store.useStore(Run)));
    const first = read(old);

    seam.sceneDev().takeOver(old, next);
    // Production fills nothing: the new scope starts again.
    expect(read(next) === first).toBe(__GWEN_DEV__);
    expect(storeImporters()).toEqual([]);
  });
});
