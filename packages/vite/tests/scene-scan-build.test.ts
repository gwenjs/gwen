/**
 * The scene flags of real minified builds: a package that renames `useService` and reuses the
 * short name for a local ships no scene navigation.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build } from "./isolated-server.js";

const packages = fileURLToPath(new URL("../../", import.meta.url));
const TIMEOUT = 120_000;
/** Text only the scene navigator holds: the markers of `bundle-scene-lean.test.ts`. */
const NAVIGATOR_MARKERS = ["superseded", "empty-history", "Known scenes:"] as const;

let base = "";
let apps = 0;
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-scan-")));
  mkdirSync(join(base, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "physics2d", "physics3d", "vite"]) {
    symlinkSync(join(packages, name), join(base, "node_modules", "@gwenjs", name), "dir");
  }
});
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** Names its imports as a library build does, and gives a local the same letter. */
const RENDERER = `import { useService as l } from "@gwenjs/core/system";
export const mount = () => l("audio");
export const each = (list, key) => {
  const l = list.pick;
  return l(key);
};
`;

const CAMERA = `import { defineSystem as d, onUpdate as o, useService as s } from "@gwenjs/core/system";
export const follow = () =>
  d("follow", () => {
    const cameras = s("cameras");
    o((dt) => cameras?.update?.(dt));
  });
export const mount = (map, key) => {
  const s = map?.get(key);
  return s ? s(key) : [s];
};
`;

interface Built {
  navigation: boolean | undefined;
  history: boolean | undefined;
  /** The scene features the scan only doubts. */
  doubts: string[];
  /** The navigator markers the chunks hold. */
  markers: string[];
}

interface FeaturesApi {
  flags(): ReadonlyMap<string, boolean>;
  doubts(): readonly { readonly feature: string }[];
}

function isFeaturesApi(value: unknown): value is FeaturesApi {
  return typeof value === "object" && value !== null && "flags" in value && "doubts" in value;
}

/** A production build of a game of one scene that calls `mount` of the package `plug`. */
async function buildGame(plug: string, push: boolean): Promise<Built> {
  const root = join(base, `app-${(apps += 1)}`);
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "index.html",
    `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  );
  write(
    "gwen.config.ts",
    `import { defineConfig } from "@gwenjs/app";\nexport default defineConfig({ mainScene: "main" });\n`,
  );
  const imports = push ? "defineScene, useScenes" : "defineScene";
  const body = push
    ? `const scenes = useScenes(); setTimeout(() => void scenes.push("main"), 1);`
    : "";
  write(
    "src/scenes/main.ts",
    `import { ${imports} } from "@gwenjs/core/scene";\nimport { mount } from "plug";\nexport const Main = defineScene("main", () => { mount(); ${body} });\n`,
  );
  write(
    "node_modules/plug/package.json",
    `{ "name": "plug", "type": "module", "exports": "./index.js" }`,
  );
  write("node_modules/plug/index.js", plug);

  const plugins = gwen();
  const result = await build({
    root,
    configFile: false,
    mode: "production",
    logLevel: "silent",
    plugins,
    build: { write: false, minify: true },
  });
  const code = (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
  const api: unknown = plugins.find((plugin) => plugin.name === "gwen:features")?.api;
  const features = isFeaturesApi(api) ? api : undefined;
  return {
    navigation: features?.flags().get("sceneNavigation"),
    history: features?.flags().get("sceneHistory"),
    doubts: (features?.doubts() ?? [])
      .map((use) => use.feature)
      .filter((feature) => feature.startsWith("scene")),
    markers: NAVIGATOR_MARKERS.filter((marker) => code.includes(marker)),
  };
}

const QUIET: Built = { navigation: false, history: false, doubts: [], markers: [] };
const PUSHING: Built = {
  navigation: true,
  history: true,
  doubts: [],
  markers: [...NAVIGATOR_MARKERS],
};

async function quietAndPushing(plug: string): Promise<{ quiet: Built; pushing: Built }> {
  return { quiet: await buildGame(plug, false), pushing: await buildGame(plug, true) };
}

describe("scene flags in a build", { timeout: TIMEOUT }, () => {
  it("renderer-three shape ships no navigation", async () => {
    expect(await quietAndPushing(RENDERER)).toEqual({ quiet: QUIET, pushing: PUSHING });
  });

  it("camera3d shape ships no navigation", async () => {
    expect(await quietAndPushing(CAMERA)).toEqual({ quiet: QUIET, pushing: PUSHING });
  });
});
