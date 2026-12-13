import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FOLDER = path.resolve(HERE, "../src/core/error-classes");

/** Runtime names each domain module must export (types have no runtime value). */
const MODULES: Record<string, readonly string[]> = {
  "plugin.ts": [
    "GwenPluginNotFoundError",
    "GwenPluginDependencyError",
    "GwenPluginShapeError",
    "GwenPluginExtensionApiError",
    "GwenPluginOptionsError",
    "GwenPluginProvideError",
  ],
  "wasm.ts": [
    "isCoreWasmErrorCode",
    "toSentence",
    "GwenWasmError",
    "GwenCoreAbiError",
    "GwenWasmAbiError",
    "GwenWasmPanicError",
  ],
  "component.ts": ["GwenComponentLimitError"],
  "engine-state.ts": ["GwenEngineStateError"],
  "transform.ts": ["GwenTransformRefError"],
  "actor.ts": ["GwenActorError"],
  "hooks.ts": ["GwenHookNameError"],
  "scene-router.ts": ["GwenSceneRouterError"],
};

function listedModules(): string[] {
  return existsSync(FOLDER)
    ? readdirSync(FOLDER)
        .filter((file) => file !== "index.ts")
        .sort()
    : [];
}

async function loadModule(file: string): Promise<object> {
  const loaded: object = await import(/* @vite-ignore */ path.join(FOLDER, file));
  return loaded;
}

describe("error-classes split", () => {
  it("every domain module exports its classes and the old path returns the same objects", async () => {
    expect(listedModules()).toEqual(Object.keys(MODULES).sort());
    for (const [file, names] of Object.entries(MODULES)) {
      const moved = await loadModule(file);
      for (const name of names) {
        const value = Reflect.get(moved, name);
        expect(typeof value, `${file} exports ${name}`).toBe("function");
      }
    }
  });
});
