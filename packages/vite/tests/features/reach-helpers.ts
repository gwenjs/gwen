// gwen:features reach — a temp game with installed packages, and one real Vite build of it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plugin } from "vite";
import { build } from "../isolated-server.js";
import type { FeaturesOption } from "../../src/features/flags.js";
import type { FeatureUse, ModuleFeatureInput } from "../../src/features/names.js";
import type { GwenDefiner } from "../../src/pipeline/types.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

/** A build that never ends is a failure, and so is one that waits for the idle limit of 30 s. */
export const TIMEOUT = 20_000;

export const PRELOAD = `import { onPreload } from "@gwenjs/core/scene";\n`;
export const NAV = `import { useScenes } from "@gwenjs/core/scene";\n`;
/** A module that reads a flag: it waits for the scan. */
export const READER = `globalThis.preload = typeof __GWEN_SCENE_PRELOAD__ !== "undefined" ? __GWEN_SCENE_PRELOAD__ : true;\n`;

export interface Project {
  readonly root: string;
  /** A folder outside the game folder, for linked and loose files. */
  readonly outside: string;
  write(rel: string, code: string): void;
  /** A package under `node_modules/` of the game. `commonjs`: without `"type": "module"`. */
  pkg(name: string, files: Readonly<Record<string, string>>, commonjs?: true): void;
  remove(): void;
}

function writeAt(file: string, code: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
}

/** A game with a stand-in of the scene entry of the engine. */
export function project(): Project {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-reach-")));
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-reach-out-")));
  const write = (rel: string, code: string): void => writeAt(path.resolve(root, rel), code);
  const pkg: Project["pkg"] = (name, files, commonjs) => {
    const type = commonjs ? "" : `, "type": "module"`;
    write(`node_modules/${name}/package.json`, `{ "name": "${name}"${type} }`);
    for (const [file, code] of Object.entries(files)) write(`node_modules/${name}/${file}`, code);
  };
  write("package.json", `{ "name": "game", "type": "module" }`);
  pkg("@gwenjs/core", {
    "scene.js": [
      `export const onPreload = (callback) => callback;`,
      `export const useScenes = () => ({ push: () => 1, back: () => 1 });`,
      ``,
    ].join("\n"),
  });
  const remove = (): void => {
    for (const dir of [root, outside]) fs.rmSync(dir, { recursive: true, force: true });
  };
  return { root, outside, write, pkg, remove };
}

export interface Failure {
  readonly code: unknown;
  readonly message: string;
}

export interface Outcome {
  readonly errors: readonly Failure[];
  flag(name: string): boolean | undefined;
  /** The notes and the warnings of `gwen:features`. */
  readonly notes: readonly string[];
  readonly warnings: readonly string[];
  /** `api.doubts()` of the build. */
  readonly doubts: readonly FeatureUse[];
}

export interface GameOptions {
  readonly features?: FeaturesOption;
  readonly definers?: readonly GwenDefiner[];
  /** The features the modules of the game declare. */
  readonly modules?: readonly ModuleFeatureInput[];
  /** `engine.debug` of the config. */
  readonly debug?: boolean;
  readonly plugins?: readonly Plugin[];
  /** Entries beside `main.js`: paths relative to the game folder. */
  readonly entries?: readonly string[];
  readonly treeshake?: false | { readonly annotations?: false };
  readonly external?: string[];
}

/** One rule of each kind: a written key and a doubt import are doubts by themselves. */
export const BEACON: ModuleFeatureInput = {
  name: "beacon",
  module: "@acme/beacon",
  required: false,
  flag: "__GWEN_BEACON__",
  uses: [
    { service: "beacon" },
    { import: "useBeacon", from: "@acme/beacon", doubt: true },
    { call: "makeLamp", from: "@acme/beacon", option: "lit" },
  ],
  with: [],
  packages: [],
};

/** Loads the module whose id ends with `late` once `first` is parsed: the scan reads `first` before. */
export function readLast(late: string, first: string): Plugin {
  let done = (): void => undefined;
  const parsed = new Promise<void>((resolve) => (done = resolve));
  return {
    name: "test:read-last",
    // Before the loaders of Vite, which answer for `?raw`.
    enforce: "pre",
    moduleParsed(info) {
      if (info.id.endsWith(first)) done();
    },
    async load(id) {
      if (id.endsWith(late)) await parsed;
      return null;
    },
  };
}

/** The errors a failed build holds. Vite wraps plugin errors in an aggregate. */
export function failuresOf(error: unknown): Failure[] {
  const list: unknown[] =
    typeof error === "object" && error !== null && "errors" in error && Array.isArray(error.errors)
      ? error.errors
      : [error];
  return list.map((one) => {
    const held = typeof one === "object" && one !== null ? one : {};
    const code = "pluginCode" in held ? held.pluginCode : "code" in held ? held.code : String(one);
    return { code, message: one instanceof Error ? one.message : "" };
  });
}

/** One app build of `main.js`, nothing written. A failed build is its answer too. */
export async function buildGame(game: Project, options: GameOptions = {}): Promise<Outcome> {
  const plugin = gwenFeaturesPlugin(
    () => options.features,
    undefined,
    () => options.modules,
    undefined,
    () => options.definers,
    () => options.debug,
  );
  const notes: string[] = [];
  const warnings: string[] = [];
  let errors: readonly Failure[] = [];
  const input = ["main.js", ...(options.entries ?? [])].map((file) => path.join(game.root, file));
  try {
    await build({
      root: game.root,
      configFile: false,
      logLevel: "silent",
      plugins: [plugin, ...(options.plugins ?? [])],
      build: {
        write: false,
        minify: false,
        rolldownOptions: {
          input,
          external: options.external ?? [],
          ...(options.treeshake === undefined ? {} : { treeshake: options.treeshake }),
          onLog(level, log) {
            if (!log.message.startsWith("[gwen:features]")) return;
            (level === "warn" ? warnings : notes).push(log.message);
          },
        },
      },
    });
  } catch (error) {
    errors = failuresOf(error);
  }
  const doubts = plugin.api?.doubts() ?? [];
  return { errors, notes, warnings, doubts, flag: (name) => plugin.api?.flags().get(name) };
}
