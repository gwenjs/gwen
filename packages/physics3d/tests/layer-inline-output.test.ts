/**
 * `physics:layer-inline` is registered by the physics3d module (through `definePhysicsModule` and
 * `kit.addSourceTransform`) and runs on the real `gwen:transform-pipeline`.
 * No mock of the context or of the pipeline: a project on disk loads the real module, `gwen()`
 * reads it, and the pipeline plugin transforms the layer-inline fixture inputs of `@gwenjs/vite`.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveConfig, type ConfigEnv, type Plugin, type UserConfig } from "vite";
import { describe, expect, it } from "vitest";
import { gwen } from "@gwenjs/vite";
import { localVitePlugin } from "./support/local-vite-plugin";

const here = dirname(fileURLToPath(import.meta.url));
const moduleEntry = join(here, "..", "src", "module.ts");
const packageRoot = join(here, "..");
// The shared cases are written on the physics2d name and rebuilt here on the physics3d name;
// `physics3d-source` is the one case written on this package.
const sharedFixturesRoot = join(here, "..", "..", "physics2d", "tests", "fixtures", "layer-inline");
const ownFixturesRoot = join(here, "fixtures", "layer-inline");
const fixtureRoots = [sharedFixturesRoot, ownFixturesRoot];
const UNIT = "physics:layer-inline";
const TWO_D = "@gwenjs/physics2d";
const THIS_PACKAGE = "@gwenjs/physics3d";
const serveEnv: ConfigEnv = { command: "serve", mode: "development" };

/** Temp project in the package dir, outside the `tests` include of tsc; jiti resolves the workspace packages from here. */
async function withProject(
  withModule: boolean,
  run: (root: string) => Promise<void>,
): Promise<void> {
  const root = realpathSync(mkdtempSync(join(here, "..", ".tmp-layer-inline-")));
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "gwen.config.ts"), "export default { modules: [] };\n");
    if (withModule) {
      const dir = join(root, "src", "modules", "physics3d");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "index.ts"),
        `export { default } from ${JSON.stringify(moduleEntry)};\n`,
      );
    }
    await run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The pipeline plugin of `gwen()`, after its `config` hook loaded the project modules. */
async function loadPipeline(root: string): Promise<Plugin> {
  let main: Plugin | undefined;
  let pipeline: Plugin | undefined;
  for (const plugin of gwen().map(localVitePlugin)) {
    if (plugin.name === "gwen") main = plugin;
    if (plugin.name === "gwen:transform-pipeline") pipeline = plugin;
  }
  if (main === undefined || pipeline === undefined) throw new Error("missing gwen plugins");
  const hook: unknown = main.config;
  if (typeof hook !== "function") throw new Error("config hook missing");
  await Reflect.apply(hook, undefined, [{ root } satisfies UserConfig, serveEnv]);
  return pipeline;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function unitNames(plugin: Plugin): string[] {
  const api: unknown = plugin.api;
  if (!isRecord(api) || !Array.isArray(api["names"])) return [];
  return api["names"].filter((name): name is string => typeof name === "string");
}

function errorCode(error: unknown): string {
  if (!isRecord(error)) return "";
  const code = error["code"];
  return typeof code === "string" ? code : "";
}

/** Calls a plugin hook, a function or an `{ handler }` object, with the host as `this`. */
function callHook(hook: unknown, args: readonly unknown[]): unknown {
  const fn = isRecord(hook) && "handler" in hook ? hook["handler"] : hook;
  if (typeof fn !== "function") throw new Error("plugin hook missing");
  return Reflect.apply(fn, host, args);
}

/** What the plugin calls on `this` while it transforms: errors throw, imports resolve beside the importer. */
const host = {
  error(value: unknown): never {
    if (value instanceof Error) throw value;
    throw Object.assign(new Error("plugin error"), isRecord(value) ? value : {});
  },
  async resolve(source: string, importer?: string): Promise<{ id: string } | null> {
    if (importer === undefined || !source.startsWith(".")) return null;
    return { id: join(dirname(importer), `${source}.ts`) };
  },
  warn(): void {},
};

/** `configResolved` then `buildStart`, with a real resolved config, as Vite does. */
async function prepare(pipeline: Plugin, root: string): Promise<void> {
  const config = await resolveConfig({ configFile: false, logLevel: "silent", root }, "serve");
  await callHook(pipeline.configResolved, [config]);
  await callHook(pipeline.buildStart, [{}]);
}

async function transform(pipeline: Plugin, code: string, id: string): Promise<string | null> {
  const result = await callHook(pipeline.transform, [code, id]);
  if (typeof result === "string") return result;
  if (isRecord(result) && typeof result["code"] === "string") return result["code"];
  return null;
}

async function layerUnitsOf(withModule: boolean): Promise<string[]> {
  let found: string[] = [];
  await withProject(withModule, async (root) => {
    const pipeline = await loadPipeline(root);
    await prepare(pipeline, root);
    found = unitNames(pipeline).filter((name) => name.endsWith(":layer-inline"));
  });
  return found;
}

interface Case {
  readonly name: string;
  readonly dir: string;
  readonly id: string;
  readonly input: string;
  readonly output: string | undefined;
  readonly errorCode: string | undefined;
}

function pick(dir: string, base: string): string {
  const tsx = join(dir, `${base}.tsx`);
  return existsSync(tsx) ? tsx : join(dir, `${base}.ts`);
}

/** A fixture dir: `input.ts(x)`, and `output.ts(x)` or `error.json` holding `{ code }`. */
function fixtureCases(): Case[] {
  const found: Case[] = [];
  const entries = fixtureRoots.flatMap((fixturesRoot) =>
    readdirSync(fixturesRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(fixturesRoot, entry.name)),
  );
  for (const dir of entries) {
    const name = basename(dir);
    const id = pick(dir, "input");
    const output = pick(dir, "output");
    const errorPath = join(dir, "error.json");
    let code: string | undefined;
    if (existsSync(errorPath)) {
      const parsed: unknown = JSON.parse(readFileSync(errorPath, "utf8"));
      code = isRecord(parsed) && typeof parsed["code"] === "string" ? parsed["code"] : undefined;
    }
    // The fixtures import `defineLayers` from physics2d. This module reads its own package, so
    // the cases are rebuilt on the physics3d name. A barrel file is read from disk and names
    // physics2d: its case belongs to the physics2d suite.
    if (existsSync(join(dir, "barrel.ts"))) continue;
    found.push({
      name,
      dir,
      id,
      input: readFileSync(id, "utf8").replaceAll(TWO_D, THIS_PACKAGE),
      output: existsSync(output)
        ? readFileSync(output, "utf8").replaceAll(TWO_D, THIS_PACKAGE)
        : undefined,
      errorCode: code,
    });
  }
  return found.sort((left, right) => left.name.localeCompare(right.name));
}

/** One build of a case on a fresh project: the transformed text, or the error code it raised. */
async function buildCase(item: Case): Promise<string | { readonly code: string }> {
  let built: string | { readonly code: string } = { code: "" };
  await withProject(true, async (root) => {
    const pipeline = await loadPipeline(root);
    await prepare(pipeline, packageRoot);
    try {
      const code = await transform(pipeline, item.input, item.id);
      built = code === null ? item.input : code;
    } catch (error) {
      built = { code: errorCode(error) };
    }
  });
  return built;
}

describe("physics:layer-inline from the physics3d module", () => {
  it("3D module registers exactly one physics:layer-inline", async () => {
    expect(await layerUnitsOf(true)).toEqual([UNIT]);
  });

  it("has at least one fixture case", () => {
    expect(fixtureCases().length).toBeGreaterThan(0);
  });

  it.each(fixtureCases())("builds fixture $name to its expected output", async (item) => {
    const built = await buildCase(item);
    if (item.errorCode !== undefined) {
      expect(built, item.name).toEqual({ code: item.errorCode });
      return;
    }
    expect(built, item.name).toBe(item.output);
  });
});
