/**
 * Tests @gwenjs/vite
 * Prefab naming in a real `vite build` of `gwenVitePlugin()`: the built output, then the built
 * bundle, core included, run on a real engine.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PluginOption } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwenFeaturesPlugin } from "../src/plugins/features.js";
import { gwenVitePlugin } from "../src/plugins/index.js";
import type { GwenViteOptions } from "../src/types.js";
import { build } from "./isolated-server.js";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));
const CORE_WASM = fileURLToPath(new URL("../../core/wasm/light/", import.meta.url));
const DISABLED: GwenViteOptions = { prefab: { disableNameInjection: true } };
const NAMED = 'name: "BulletPrefab"';

const IMPORTED = `import { defineComponent, Types } from "@gwenjs/core";
import { definePrefab } from "@gwenjs/core/actor";

const Pos = defineComponent({ name: "BuildPos", schema: { x: Types.f32 } });
export const BulletPrefab = definePrefab([Pos]);
`;

// `structuredClone` keeps `Pos` a binding in the output: a literal would be inlined.
const AUTO_IMPORTED = `const Pos = structuredClone({ name: "BuildPos", schema: {} });
export const BulletPrefab = definePrefab([Pos]);
`;

const GAME = `import { createEngine, defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";

const Pos = defineComponent({ name: "BuildInitPos", schema: { x: Types.f32 } });
export const BulletPrefab = definePrefab([Pos], {
  init: (props: { x: number }, set) => {
    set(Pos, { x: props.x });
  },
});
const Bullet = defineActor("Bullet", BulletPrefab, () => ({}));

export async function run(wasm) {
  const engine = await createEngine(wasm);
  try {
    await engine.use(Bullet._plugin);
    const id = Bullet._plugin.spawn({ x: 7 });
    return { x: engine.getComponent(id, Pos)?.x, name: BulletPrefab.__prefabName__ };
  } finally {
    await engine.stop();
  }
}
`;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

interface Built {
  /** Every chunk of the build, joined. */
  readonly code: string;
  /** The entry chunk on disk. */
  readonly entry: string;
}

/** Builds `source` as the entry of a project under this package, so `@gwenjs/core` resolves. */
async function built(
  source: string,
  mode: "development" | "production",
  plugins: PluginOption[],
  external: RegExp[],
): Promise<Built> {
  const root = mkdtempSync(join(PACKAGE, ".prefab-name-build-"));
  roots.push(root);
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "main.ts"), source);
  await build({
    configFile: false,
    root,
    mode,
    logLevel: "silent",
    plugins,
    build: {
      outDir: "dist",
      minify: false,
      lib: { entry: "src/main.ts", formats: ["es"], fileName: () => "main.js" },
      rollupOptions: { external },
    },
  });
  const entry = join(root, "dist", "main.js");
  return { code: readFileSync(entry, "utf8"), entry };
}

/** The output of a build of `source` with core left out. */
async function codeOf(
  source: string,
  mode: "development" | "production",
  options: GwenViteOptions,
): Promise<string> {
  return (await built(source, mode, [gwenVitePlugin(options)], [/^@gwenjs\//])).code;
}

describe("prefab names in a vite build", { timeout: 120_000 }, () => {
  it("vite build names BulletPrefab in both modes and not with disableNameInjection", async () => {
    for (const mode of ["development", "production"] as const) {
      expect(await codeOf(IMPORTED, mode, {}), mode).toContain(NAMED);
      const off = await codeOf(IMPORTED, mode, DISABLED);
      expect(off, mode).not.toContain(NAMED);
      expect(off, mode).toContain("definePrefab([Pos]);");
    }
  });

  it("vite build names an auto-imported prefab in both modes and not with disableNameInjection", async () => {
    const autoImports = [{ name: "definePrefab", from: "@gwenjs/core/actor" }];
    for (const mode of ["development", "production"] as const) {
      const named = await codeOf(AUTO_IMPORTED, mode, { autoImports });
      expect(named, mode).toContain('from "@gwenjs/core/actor"');
      expect(named, mode).toContain(NAMED);
      const off = await codeOf(AUTO_IMPORTED, mode, { ...DISABLED, autoImports });
      expect(off, mode).toContain('from "@gwenjs/core/actor"');
      expect(off, mode).not.toContain(NAMED);
      expect(off, mode).toContain("definePrefab([Pos]);");
    }
  });

  it("a production build runs the prefab init, named or with disableNameInjection", async () => {
    const glue: unknown = await import(
      /* @vite-ignore */ pathToFileURL(join(CORE_WASM, "gwen_core_factory.js")).href
    );
    const wasmModule = await WebAssembly.compile(
      new Uint8Array(readFileSync(join(CORE_WASM, "gwen_core_bg.wasm"))),
    );
    const cases = [
      { options: {}, name: "BulletPrefab" },
      { options: DISABLED, name: "anonymous" },
    ];
    for (const { options, name } of cases) {
      const features = gwenFeaturesPlugin();
      const { entry } = await built(GAME, "production", [gwenVitePlugin(options), features], []);
      expect(features.api?.flags().get("prefabInit"), name).toBe(true);
      const game: unknown = await import(/* @vite-ignore */ pathToFileURL(entry).href);
      if (typeof game !== "object" || game === null || !("run" in game)) {
        throw new Error("the built entry has no run");
      }
      if (typeof game.run !== "function") throw new Error("run is not a function");
      const spawned: unknown = await game.run({ glue, wasmModule, wasmInstance: "isolated" });
      expect(spawned).toEqual({ x: 7, name });
    }
  });
});
