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
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";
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

/** True for a package specifier; a relative or absolute path is bundled so the pipeline can follow a barrel. */
function isBare(id: string): boolean {
  return !id.startsWith(".") && !isAbsolute(id);
}

/**
 * One real Vite build of `entry` in the project at `root`, with `gwen()` and a probe placed right
 * after the pipeline plugin. Vite calls every hook with its own plugin context.
 *
 * @returns The pipeline plugin, and what the pipeline handed on for `entry`: the text, or the raised error.
 */
async function buildEntry(
  root: string,
  entry: string,
): Promise<{ pipeline: Plugin; output: string | { readonly code: string } }> {
  const plugins = gwen().map(localVitePlugin);
  const pipeline = plugins.find((plugin) => plugin.name === "gwen:transform-pipeline");
  if (pipeline === undefined) throw new Error("missing gwen:transform-pipeline");
  let output: string | { readonly code: string } = { code: "" };
  const probe: Plugin = {
    name: "test:probe",
    enforce: "pre",
    transform(code, id) {
      if (id === entry) output = code;
      return null;
    },
  };
  try {
    await build({
      configFile: false,
      root,
      logLevel: "silent",
      plugins: [...plugins, probe],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: entry, external: isBare },
      },
    });
  } catch (error) {
    output = { code: errorCode(isRecord(error) ? error["cause"] : error) };
  }
  return { pipeline, output };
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

async function layerUnitsOf(withModule: boolean): Promise<string[]> {
  let found: string[] = [];
  await withProject(withModule, async (root) => {
    const entry = join(root, "src", "app.ts");
    writeFileSync(entry, "export const app = 1;\n");
    const { pipeline } = await buildEntry(root, entry);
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
    // The case folder is copied into the project: a barrel is followed inside the project root.
    const dir = join(root, "cases", item.name);
    mkdirSync(dir, { recursive: true });
    if (existsSync(item.dir)) cpSync(item.dir, dir, { recursive: true });
    const entry = join(dir, basename(item.id));
    writeFileSync(entry, item.input);
    built = (await buildEntry(root, entry)).output;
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
