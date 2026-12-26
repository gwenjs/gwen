/**
 * `@gwenjs/physics2d` has no sensor call of its own: a game uses `handle.onEnter` / `handle.onExit`.
 * Each test reads the source first, then the built files, which need `pnpm build:ts`.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { GwenKit } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";

import * as internalSource from "../src/internal";
import * as publicSource from "../src/index";
import moduleSource from "../src/module";

const REMOVED = ["_dispatchSensorEnter", "onSensorEnter", "onSensorExit"];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const built = (file: string) => import(pathToFileURL(path.join(root, "dist", file)).href);

const held = (entry: object): string[] => REMOVED.filter((name) => name in entry);

/** The names among `REMOVED` that the setup of the module auto-imports. */
async function autoImported(mod: typeof moduleSource): Promise<string[]> {
  const imports: Parameters<GwenKit["addAutoImports"]>[0] = [];
  await mod.setup(
    {},
    {
      addPlugin() {},
      addAutoImports: (list) => void imports.push(...list),
      addVitePlugin() {},
      addSourceTransform() {},
      extendViteConfig() {},
      useFeature() {},
      hook() {},
      options: {},
    },
  );
  expect(imports).toContainEqual({ name: "useStaticBody", from: "@gwenjs/physics2d" });
  return imports.map(({ name }) => name).filter((name) => REMOVED.includes(name));
}

describe("physics2d without the sensor calls", () => {
  it("the entries of physics2d export neither sensor call", async () => {
    expect({ index: held(publicSource), internal: held(internalSource) }).toEqual({
      index: [],
      internal: [],
    });
    const index: object = await built("index.js");
    const internal: object = await built("internal.js");
    expect({ index: held(index), internal: held(internal) }).toEqual({ index: [], internal: [] });
  });

  it("the auto-imports of physics2d hold neither sensor call", async () => {
    expect(await autoImported(moduleSource)).toEqual([]);
    const loaded: { default: typeof moduleSource } = await built("module.js");
    expect(await autoImported(loaded.default)).toEqual([]);
  });

  it("the physics2d README names neither sensor call", () => {
    const readme = readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain("useStaticBody");
    expect(REMOVED.filter((name) => readme.includes(name))).toEqual([]);
  });
});
