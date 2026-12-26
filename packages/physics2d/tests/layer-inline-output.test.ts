/**
 * `physics:layer-inline` is registered by the physics2d module (through `definePhysicsModule` and
 * `kit.addSourceTransform`) and runs on the real `gwen:transform-pipeline`.
 * No mock of the context or of the pipeline: a project on disk loads the real module, `gwen()`
 * reads it, and the pipeline plugin transforms the layer-inline fixture inputs of `@gwenjs/vite`.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type Plugin, type ViteDevServer } from "vite";
import { describe, expect, it } from "vitest";
import { gwen } from "@gwenjs/vite";
import { makeTempProject, removeTempProject } from "./src/layer-inline-temp";

const here = dirname(fileURLToPath(import.meta.url));
const moduleEntry = join(here, "..", "src", "module.ts");
const fixturesRoot = join(here, "fixtures", "layer-inline");
const UNIT = "physics:layer-inline";

/** A dev server on a temp project, and the code each module had when it left the `gwen()` plugins. */
interface Session {
  readonly root: string;
  readonly server: ViteDevServer;
  readonly seen: Map<string, string>;
}

/** Records, per id, the code the `gwen()` plugins hand on (before esbuild strips the types). */
function capturePlugin(seen: Map<string, string>): Plugin {
  return {
    name: "test:capture",
    enforce: "pre",
    transform(code, id) {
      seen.set(id, code);
      return null;
    },
  };
}

/** Bare specifiers are not followed beyond the project: the fixtures name packages this test project does not hold. */
function bareExternal(): Plugin {
  return {
    name: "test:bare-external",
    enforce: "pre",
    resolveId(source) {
      if (source.startsWith(".") || source.startsWith("/")) return null;
      return { id: source, external: true };
    },
  };
}

/** `gwen()` adds its `@gwenjs/*` entries to `optimizeDeps.include`; emptied, no server starts a cold pre-bundle. */
function withoutPrebundle(): Plugin {
  return {
    name: "test:no-prebundle",
    configResolved(config) {
      config.optimizeDeps.include = [];
      for (const environment of Object.values(config.environments)) {
        environment.optimizeDeps.include = [];
      }
    },
  };
}

/**
 * Temp project in the package dir, outside the `tests` include of tsc; jiti resolves the workspace packages from here.
 * The fixtures are copied under the project root, so a barrel is followed inside it.
 */
async function withProject(
  withModule: boolean | string,
  run: (session: Session) => Promise<void>,
): Promise<void> {
  const root = makeTempProject(join(here, ".."));
  let server: ViteDevServer | undefined;
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "gwen.config.ts"), "export default { modules: [] };\n");
    cpSync(fixturesRoot, join(root, "fixtures"), { recursive: true });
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
    const seen = new Map<string, string>();
    server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      clearScreen: false,
      cacheDir: join(root, ".vite"),
      plugins: [...gwen(), capturePlugin(seen), bareExternal(), withoutPrebundle()],
      server: { middlewareMode: true, hmr: false, watch: null, host: "127.0.0.1" },
    });
    await run({ root, server, seen });
  } finally {
    await server?.close();
    removeTempProject(root);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function unitNames(session: Session): string[] {
  const pipeline = session.server.config.plugins.find(
    (plugin) => plugin.name === "gwen:transform-pipeline",
  );
  const api: unknown = pipeline?.api;
  if (!isRecord(api) || !Array.isArray(api["names"])) return [];
  return api["names"].filter((name): name is string => typeof name === "string");
}

function errorCode(error: unknown): string {
  if (!isRecord(error)) return "";
  const code = error["code"];
  return typeof code === "string" ? code : "";
}

/** The code `gwen()` hands on for `code` at `id`; a rejection of the real container is the error to read. */
async function transform(session: Session, code: string, id: string): Promise<string> {
  await session.server.environments.client.moduleGraph.ensureEntryFromUrl(id);
  await session.server.pluginContainer.transform(code, id);
  const handed = session.seen.get(id);
  if (handed === undefined) throw new Error(`no plugin handed on ${id}`);
  return handed;
}

async function layerUnitsOf(withModule: boolean): Promise<string[]> {
  let found: string[] = [];
  await withProject(withModule, async (session) => {
    found = unitNames(session).filter((name) => name.endsWith(":layer-inline"));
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
  await withProject(true, async (session) => {
    const id = join(session.root, "fixtures", item.name, basename(item.id));
    try {
      built = await transform(session, item.input, id);
    } catch (error) {
      built = { code: errorCode(error) };
    }
  });
  return built;
}

const AWAIT_INPUT =
  'import { defineLayers } from "@gwenjs/physics2d";\nimport { onEnter } from "@gwenjs/core/scene";\n\nexport const layers = defineLayers;\nconst Layers = defineLayers({ wall: 4 });\n\nonEnter(async () => {\n  const value = await load(Layers.wall + /*@map*/ mark);\n  await next();\n  report(value);\n});\n';
const AWAIT_OUTPUT =
  'import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";\nimport { defineLayers } from "@gwenjs/physics2d";\nimport { onEnter } from "@gwenjs/core/scene";\n\nexport const layers = defineLayers;\n\n\nonEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {\n  const value = __resume(await __wait(()=>load(4 + /*@map*/ mark)));\n  __resume(await __wait(()=>next()));\n  report(value);\n } finally { __leave(); }});\n';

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
    const row: Case = {
      name: "layer-ref-in-await",
      dir: join(fixturesRoot, "layer-ref-in-await"),
      id: join(fixturesRoot, "layer-ref-in-await", "input.ts"),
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
const ACME_MODULE = `import { createLayerInlineTransform, definePhysicsModule } from "@gwenjs/physics-core/module";
export default definePhysicsModule({
  name: "@acme/physics-x",
  configKey: "physicsX",
  coreBuild: { id: "physics2d" },
  defaults: {},
  plugin: { src: "@acme/physics-x", export: "PhysicsXPlugin" },
  vitePlugin: () => ({ name: "physics-x-vite" }),
  autoImports: [],
  sourceTransforms: () => [createLayerInlineTransform("@acme/physics-x")],
});
`;

/** One transform of `input` in a fresh project that loads `module`. */
async function transformWith(module: boolean | string, input: string): Promise<string> {
  let built = input;
  await withProject(module, async (session) => {
    built = await transform(session, input, join(session.root, "src", "app.ts"));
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
