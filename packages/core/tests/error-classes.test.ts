import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as oldPath from "../src/engine/engine-errors.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FOLDER = path.resolve(HERE, "../src/core/error-classes");
const OLD_FILE = path.resolve(HERE, "../src/engine/engine-errors.ts");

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

const ERRORS_DOC = `/**
 * @file Engine error types and error codes.
 *
 * Pure type/class definitions with no runtime
 * engine dependencies. Safe to import without pulling in the full engine module.
 */
`;

function listedModules(): string[] {
  return existsSync(FOLDER) ? readdirSync(FOLDER).sort() : [];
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
        expect(Reflect.get(oldPath, name), `old path ${name}`).toBe(value);
      }
    }
  });

  it("no domain module imports the old path", () => {
    const files = listedModules();
    expect(files).toEqual(Object.keys(MODULES).sort());
    for (const file of files) {
      const text = readFileSync(path.join(FOLDER, file), "utf8");
      expect(text, file).not.toMatch(/engine-errors/);
    }
  });

  it("engine-errors.ts declares nothing and only re-exports", () => {
    const text = readFileSync(OLD_FILE, "utf8");
    expect(text.startsWith(ERRORS_DOC)).toBe(true);
    const code = text
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/export (?:type )?\{[^}]*\} from "[^"]+";/g, "");
    expect(code.trim()).toBe("");
  });
});
