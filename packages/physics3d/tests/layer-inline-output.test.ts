/**
 * `physics:layer-inline` is registered by the physics3d module (through `definePhysicsModule` and
 * `kit.addSourceTransform`) and runs on the real `gwen:transform-pipeline`.
 * No mock of the context or of the pipeline: a project on disk loads the real module, `gwen()`
 * reads it, and the pipeline plugin transforms the layer-inline fixture inputs of `@gwenjs/vite`.
 */

import {
  cpSync,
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
import { createServer, type Plugin, type ViteDevServer } from "vite";
import { describe, expect, it } from "vitest";
import { gwen } from "@gwenjs/vite";
import { localVitePlugin } from "./support/local-vite-plugin";

const here = dirname(fileURLToPath(import.meta.url));
const moduleEntry = join(here, "..", "src", "module.ts");
// The shared cases are written on the physics2d name and rebuilt here on the physics3d name;
// `physics3d-source` is the one case written on this package.
const sharedFixturesRoot = join(here, "..", "..", "physics2d", "tests", "fixtures", "layer-inline");
const ownFixturesRoot = join(here, "fixtures", "layer-inline");
const fixtureRoots = [sharedFixturesRoot, ownFixturesRoot];
const UNIT = "physics:layer-inline";
const TWO_D = "@gwenjs/physics2d";
const THIS_PACKAGE = "@gwenjs/physics3d";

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
  withModule: boolean,
  run: (session: Session) => Promise<void>,
): Promise<void> {
  const root = realpathSync(mkdtempSync(join(here, "..", ".tmp-layer-inline-")));
  let server: ViteDevServer | undefined;
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "gwen.config.ts"), "export default { modules: [] };\n");
    for (const fixtures of fixtureRoots)
      cpSync(fixtures, join(root, "fixtures"), { recursive: true });
    if (withModule) {
      const dir = join(root, "src", "modules", "physics3d");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "index.ts"),
        `export { default } from ${JSON.stringify(moduleEntry)};\n`,
      );
    }
    const seen = new Map<string, string>();
    server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      clearScreen: false,
      cacheDir: join(root, ".vite"),
      plugins: [
        ...gwen().map(localVitePlugin),
        capturePlugin(seen),
        bareExternal(),
        withoutPrebundle(),
      ],
      server: { middlewareMode: true, hmr: false, watch: null, host: "127.0.0.1" },
    });
    await run({ root, server, seen });
  } finally {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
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
