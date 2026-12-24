/** Builds the page example with the `@gwenjs/vite` plugin and loads the result. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import { gwenVitePlugin } from "@gwenjs/vite";
import type { SceneManifestRegistry } from "@gwenjs/core/testing";

type SceneFactory = Parameters<SceneManifestRegistry["register"]>[0];
const testsRoot = fileURLToPath(new URL("../", import.meta.url));

export interface Game {
  /** What the actors of the example read from the store. */
  readonly seen: readonly unknown[];
  readonly scene: SceneFactory;
}

function isSceneFactory(value: unknown): value is SceneFactory {
  return (
    typeof value === "object" &&
    value !== null &&
    "sceneName" in value &&
    typeof value.sceneName === "string" &&
    "factory" in value &&
    typeof value.factory === "function"
  );
}

/** The GWEN packages stay imports, so the game and the test share one engine source. */
async function transform(root: string, entry: string): Promise<string> {
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    plugins: [gwenVitePlugin()],
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ["es"] },
      rolldownOptions: { external: /^(@gwenjs|#gwen)\// },
    },
  });
  for (const bundle of Array.isArray(result) ? result : [result]) {
    if (!("output" in bundle)) continue;
    return bundle.output[0].code;
  }
  throw new Error("the build wrote no bundle");
}

export async function loadGame(code: string, sceneName: string): Promise<Game> {
  // The `tmp-kit-fixture-` prefix is the one .gitignore covers in this folder.
  const root = mkdtempSync(path.join(testsRoot, "tmp-kit-fixture-shared-state-"));
  try {
    const entry = path.join(root, "game.ts");
    writeFileSync(entry, `${code}\n`);
    const built = path.join(root, "built.ts");
    writeFileSync(built, await transform(root, entry));
    const loaded: unknown = await import(pathToFileURL(built).href);
    if (typeof loaded !== "object" || loaded === null) throw new Error("the game has no exports");
    const exports = new Map<string, unknown>(Object.entries(loaded));
    const seen = exports.get("seen");
    const scene = exports.get(sceneName);
    if (!Array.isArray(seen) || !isSceneFactory(scene)) {
      throw new Error(`the game has no seen list or no ${sceneName} scene`);
    }
    return { seen, scene };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
