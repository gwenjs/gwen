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

/** Names listed under `field` of a manifest, or none. */
function manifestNames(manifest: unknown, field: string): string[] {
  if (!isRecord(manifest)) return [];
  const section: unknown = manifest[field];
  if (typeof section !== "object" || section === null) return [];
  return Object.keys(section);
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
    const core = readJson("../../physics-core/package.json");
    const twoD = readJson("../package.json");
    const threeD = readJson("../../physics3d/package.json");
    for (const manifest of [core, twoD, threeD]) {
      expect(manifestNames(manifest, "dependencies")).not.toContain(vite);
      expect(manifestNames(manifest, "peerDependencies")).not.toContain(vite);
    }
    expect(manifestNames(twoD, "devDependencies")).toContain(vite);
    expect(manifestNames(threeD, "devDependencies")).toContain(vite);
  });
});
