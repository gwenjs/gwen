/**
 * @file The `./module` surface of `@gwenjs/physics2d` and the manifests of the physics packages.
 *
 * This package's `tsconfig.json` includes `src` only, so `tsc` does not typecheck this file.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveConfig, type Plugin } from "vite";
import { describe, expect, it } from "vitest";
import { GwenError, type GwenKit } from "@gwenjs/schema";
import physicsModule from "../src/module";

const MISSING_LINE = "[physics2dVitePlugin()] gwen:transform-pipeline is not in the Vite config.";

function readJson(rel: string): unknown {
  return JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The names a manifest section lists, or none when the section is absent. */
function namesOf(section: unknown): string[] {
  return typeof section === "object" && section !== null ? Object.keys(section) : [];
}

/** The dependency sections of a parsed `package.json`; an absent section lists no name. */
function readManifest(rel: string): {
  dependencies: string[];
  peerDependencies: string[];
  devDependencies: string[];
} {
  const manifest = readJson(rel);
  if (!isRecord(manifest)) return { dependencies: [], peerDependencies: [], devDependencies: [] };
  return {
    dependencies: namesOf(manifest["dependencies"]),
    peerDependencies: namesOf(manifest["peerDependencies"]),
    devDependencies: namesOf(manifest["devDependencies"]),
  };
}

/** Runs the module setup and returns the Vite plugins it handed to the kit. */
async function addedVitePlugins(): Promise<Plugin[]> {
  const plugins: Plugin[] = [];
  const kit: GwenKit = {
    addPlugin() {},
    addAutoImports() {},
    addVitePlugin(plugin) {
      plugins.push(plugin);
    },
    addSourceTransform() {},
    extendViteConfig() {},
    hook() {},
    options: {},
  };
  await physicsModule.setup({}, kit);
  return plugins;
}

describe("@gwenjs/physics2d ./module surface", () => {
  it("the ./module surface drops physics2dVitePlugin and the module plugin still checks the pipeline", async () => {
    const loaded = await import("../src/module");
    expect(Object.keys(loaded)).toEqual(["default"]);

    const snapshot = readJson("../public-api.snap.json");
    const moduleEntry =
      typeof snapshot === "object" && snapshot !== null && "./module" in snapshot
        ? snapshot["./module"]
        : null;
    expect(moduleEntry).toEqual({ values: ["default"], types: [] });

    const plugins = await addedVitePlugins();
    expect(plugins.map((plugin) => plugin.name)).toEqual(["gwen:physics2d"]);

    let failure: unknown;
    try {
      await resolveConfig(
        { configFile: false, logLevel: "silent", server: { host: "127.0.0.1" }, plugins },
        "serve",
      );
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(GwenError);
    if (!(failure instanceof GwenError)) return;
    expect(failure.code).toBe("PHYSICS2D:VITE_PIPELINE_" + "MISSING");
    expect(failure.message.split("\n")[0]).toBe(MISSING_LINE);
  });

  it("no physics manifest has @gwenjs/vite as dependency or peer", () => {
    const vite = "@gwenjs/vite";
    const core = readManifest("../../physics-core/package.json");
    const twoD = readManifest("../package.json");
    const threeD = readManifest("../../physics3d/package.json");
    for (const manifest of [core, twoD, threeD]) {
      expect(manifest.dependencies).not.toContain(vite);
      expect(manifest.peerDependencies).not.toContain(vite);
    }
    expect(twoD.devDependencies).toContain(vite);
    expect(threeD.devDependencies).toContain(vite);
  });
});
