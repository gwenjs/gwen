/**
 * `physics:layer-inline` is registered by the physics2d module (through `definePhysicsModule` and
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
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveConfig, type ConfigEnv, type Plugin, type UserConfig } from "vite";
import { describe, expect, it } from "vitest";
import { gwen } from "@gwenjs/vite";

const here = dirname(fileURLToPath(import.meta.url));
const moduleEntry = join(here, "..", "src", "module.ts");
const coreRoot = join(here, "..", "..", "physics-core");
const fixturesRoot = join(coreRoot, "tests", "fixtures", "layer-inline");
const UNIT = "physics:layer-inline";
const serveEnv: ConfigEnv = { command: "serve", mode: "development" };

/** Temp project in the package dir, outside the `tests` include of tsc; jiti resolves the workspace packages from here. */
async function withProject(
  withModule: boolean | string,
  run: (root: string) => Promise<void>,
): Promise<void> {
  const root = realpathSync(mkdtempSync(join(here, "..", ".tmp-layer-inline-")));
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "gwen.config.ts"), "export default { modules: [] };\n");
    if (withModule !== false) {
      const dir = join(root, "src", "modules", "physics2d");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "index.ts"),
        typeof withModule === "string"
          ? withModule
          : `export { default } from ${JSON.stringify(moduleEntry)};\n`,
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
  for (const plugin of gwen()) {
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
  for (const entry of readdirSync(fixturesRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    // Defined from physics3d: this module must leave it untouched (see the physics3d test below).
    if (entry.name === "physics3d-source") continue;
    const dir = join(fixturesRoot, entry.name);
    const id = pick(dir, "input");
    const output = pick(dir, "output");
    const errorPath = join(dir, "error.json");
    let code: string | undefined;
    if (existsSync(errorPath)) {
      const parsed: unknown = JSON.parse(readFileSync(errorPath, "utf8"));
      code = isRecord(parsed) && typeof parsed["code"] === "string" ? parsed["code"] : undefined;
    }
    found.push({
      name: entry.name,
      dir,
      id,
      input: readFileSync(id, "utf8"),
      output: existsSync(output) ? readFileSync(output, "utf8") : undefined,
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
    // The fixture barrels live under the physics-core package: a barrel is followed inside the project root.
    await prepare(pipeline, coreRoot);
    try {
      const code = await transform(pipeline, item.input, item.id);
      built = code === null ? item.input : code;
    } catch (error) {
      built = { code: errorCode(error) };
    }
  });
  return built;
}

const AWAIT_INPUT =
  'import { defineLayers } from "@gwenjs/physics2d";\nimport { onEnter } from "@gwenjs/core/scene";\n\nexport const layers = defineLayers;\nconst Layers = defineLayers({ wall: 4 });\n\nonEnter(async () => {\n  const value = await load(Layers.wall + /*@map*/ mark);\n  await next();\n  report(value);\n});\n';
const AWAIT_OUTPUT =
  'import { executeAsync as __executeAsync } from "@gwenjs/core/bootstrap";\nimport { defineLayers } from "@gwenjs/physics2d";\nimport { onEnter } from "@gwenjs/core/scene";\n\nexport const layers = defineLayers;\n\n\nonEnter(async () => { let __temp, __restore;\n  const value = (([__temp,__restore]=__executeAsync(()=>load(4 + /*@map*/ mark))),__temp=await __temp,__restore(),__temp);\n  ;(([__temp,__restore]=__executeAsync(()=>next())),await __temp,__restore());\n  report(value);\n});\n';

describe("physics:layer-inline from the physics2d module", () => {
  it("2D module registers exactly one physics:layer-inline", async () => {
    expect(await layerUnitsOf(true)).toEqual([UNIT]);
  });

  it("no module, no unit; the 2D module adds one", async () => {
    expect(await layerUnitsOf(false)).toEqual([]);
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

  // A string row: the output names a core-internal import, which no fixture file of this package may hold.
  it("builds the string row layer-ref-in-await", async () => {
    const id = join(fixturesRoot, "layer-ref-in-await", "input.ts");
    const row: Case = {
      name: "layer-ref-in-await",
      dir: join(fixturesRoot, "layer-ref-in-await"),
      id,
      input: AWAIT_INPUT,
      output: AWAIT_OUTPUT,
      errorCode: undefined,
    };
    expect(await buildCase(row), row.name).toBe(AWAIT_OUTPUT);
  });

  it("a second build gives equal output", async () => {
    const decl = fixtureCases().find((item) => item.name === "decl-removed");
    expect(decl?.name).toBe("decl-removed");
    if (decl === undefined) return;
    const first = await buildCase(decl);
    const second = await buildCase(decl);
    expect(first).toBe(decl.output);
    expect(second).toBe(first);
  });
});

/** A module of another package, built with the same helper the dimension packages use. */
const ACME_MODULE = `import { definePhysicsModule } from "@gwenjs/physics-core/module";
export default definePhysicsModule({
  name: "@acme/physics-x",
  configKey: "physicsX",
  coreBuild: { id: "physics2d" },
  defaults: {},
  plugin: { src: "@acme/physics-x", export: "PhysicsXPlugin" },
  vitePlugin: () => ({ name: "physics-x-vite" }),
  autoImports: [],
});
`;

/** One transform of `input` in a fresh project that loads `module`. */
async function transformWith(module: boolean | string, input: string): Promise<string> {
  let built = input;
  await withProject(module, async (root) => {
    const pipeline = await loadPipeline(root);
    await prepare(pipeline, root);
    const code = await transform(pipeline, input, join(root, "src", "app.ts"));
    built = code === null ? input : code;
  });
  return built;
}

describe("physics:layer-inline reads the package of its own module", () => {
  it("a module built with another name inlines defineLayers from its own package", async () => {
    const input =
      'import { defineLayers } from "@acme/physics-x";\nconst L = defineLayers({ wall: 4 });\nexport const w = L.wall + /*@map*/ kept;\n';
    const built = await transformWith(ACME_MODULE, input);
    expect(built).toContain("export const w = 4 + /*@map*/ kept;");
    expect(built).not.toContain("L.wall");
  });

  it("the 2D module leaves defineLayers imported from physics3d untouched", async () => {
    const input =
      'import { defineLayers } from "@gwenjs/physics3d";\nconst L = defineLayers({ anchor: 1 });\nexport const v = L.anchor + /*@map*/ kept;\n';
    expect(await transformWith(true, input)).toBe(input);
  });
});
