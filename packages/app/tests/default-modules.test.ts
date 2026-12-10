import { describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig as resolveConfig } from "../src/config.js";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));

/** The table, or `undefined` while the file does not exist. */
async function loadTable(): Promise<unknown> {
  const url = new URL("../src/default-modules.ts", import.meta.url).href;
  const loaded: unknown = await import(/* @vite-ignore */ url).catch(() => undefined);
  return typeof loaded === "object" && loaded !== null
    ? Reflect.get(loaded, "DEFAULT_MODULES")
    : undefined;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(join(dir, entry.name))
      : entry.name.endsWith(".ts")
        ? [join(dir, entry.name)]
        : [],
  );
}

const VIEWPORTS = {
  src: "@gwenjs/renderer-core",
  export: "RenderHostPlugin",
  name: "gwen:viewports",
  optionsFrom: { viewports: "viewports" },
  provides: ["viewportManager", "cameraManager", "layerManager"],
};
const SCREEN = {
  src: "@gwenjs/renderer-core",
  export: "ScreenPlugin",
  name: "gwen:screen",
  optionsFrom: "screen",
  provides: ["screenService"],
};

describe("default modules of the app", () => {
  it("the table holds two string rows and no source imports renderer-core", async () => {
    expect(await loadTable()).toEqual([
      { module: "@gwenjs/core/tween/module" },
      { module: "@gwenjs/renderer-core/module" },
    ]);
    const importers = sourceFiles(SRC).filter((file) =>
      /(?:\bfrom|\bimport\s*\(|\bimport)\s*["']@gwenjs\/renderer-core/.test(
        readFileSync(file, "utf-8"),
      ),
    );
    expect(importers).toEqual([]);
  });

  it("setupModules declares both bootstrap plugins once", async () => {
    const app = new GwenApp();
    const config = resolveConfig({});
    await app.setupModules(config);
    await app.setupModules(config);
    expect(app.bootstrapDeclarations).toEqual([VIEWPORTS, SCREEN]);
    const names = app.pluginDeclarations.map((entry) => entry.name);
    expect(names).not.toContain("gwen:viewports");
    expect(names).not.toContain("gwen:screen");
    expect(names).toContain("gwen:tween");
  });

  it("both rows load from the app", async () => {
    const root = mkdtempSync(join(tmpdir(), "gwen-app-default-modules-"));
    try {
      const asked: string[] = [];
      const app = new GwenApp();
      await app.setupModules(
        resolveConfig({}),
        async (name) => {
          asked.push(name);
          throw new Error(`unexpected module ${name}`);
        },
        { root },
      );
      expect(asked).toEqual([]);
      expect(app.bootstrapDeclarations).toEqual([VIEWPORTS, SCREEN]);
      expect(app.pluginDeclarations.map((entry) => entry.name)).toContain("gwen:tween");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
