/**
 * Layer seams: the lower layers of `@gwenjs/core` import nothing from the dev layer, and the
 * `layers:@gwenjs/core` rows of the baseline are gone.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreDir = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const src = join(coreDir, "src");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function textOf(file: string): string {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourcesUnder(path));
    else if (path.endsWith(".ts")) out.push(path);
  }
  return out;
}

/** Every `.ts`, `.mts` and `.mjs` file under `dir`. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(path));
    else if (/\.(?:ts|mts|mjs)$/.test(path)) out.push(path);
  }
  return out;
}

/** Specifiers of every `from "x"`, `import "x"` and `import("x")` in a file. */
function specifiers(text: string): string[] {
  const found: string[] = [];
  const pattern = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g;
  for (const match of text.matchAll(pattern)) {
    const specifier = match[1];
    if (specifier !== undefined) found.push(specifier);
  }
  return found;
}

function importsOf(file: string, part: string): string[] {
  return specifiers(textOf(file)).filter((specifier) => specifier.includes(part));
}

describe("layer seams", () => {
  it("lower layers import no hmr or introspection file", () => {
    const offenders: string[] = [];
    for (const dir of ["system", "actor", "scene", "hooks", "engine", "utils"]) {
      for (const file of sourcesUnder(join(src, dir))) {
        for (const part of ["/hmr/", "/introspection/"]) {
          for (const specifier of importsOf(file, part)) {
            offenders.push(`${file.slice(src.length + 1)} -> ${specifier}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the scene entry names no router and the router folder is gone", () => {
    const entry = textOf(join(src, "scene-entry.ts"));
    const names = [
      "defineSceneRouter",
      "RouteConfig",
      "SceneRouterOptions",
      "SceneRouterDefinition",
      "SceneRouterHandle",
      "EventsOf",
      "StatesOf",
      "TransitionEffect",
      "SceneInput",
    ];
    const snapshot: unknown = JSON.parse(
      readFileSync(join(coreDir, "public-api.snap.json"), "utf8"),
    );
    const block = isRecord(snapshot) ? snapshot["./scene"] : undefined;
    const listed = isRecord(block) ? [block.values, block.types].flat() : [];
    expect({
      inEntry: names.filter((name) => new RegExp(`\\b${name}\\b`).test(entry)),
      inSnapshot: names.filter((name) => listed.includes(name)),
      routerImports: importsOf(join(src, "scene-entry.ts"), "router/"),
      folder: existsSync(join(src, "router")),
    }).toEqual({ inEntry: [], inSnapshot: [], routerImports: [], folder: false });
  });

  it("tests outside the router pins name no router composable", () => {
    const needle = ["useScene", "Router"].join("");
    const pins = [
      "composable-context.test.ts",
      "composable-surface.test.ts",
      join("errors", "context-error-names.test.ts"),
      join("errors", "scene-preload-error.test.ts"),
    ];
    const offenders = filesUnder(join(coreDir, "tests"))
      .map((file) => relative(join(coreDir, "tests"), file))
      .filter((name) => !pins.includes(name))
      .filter((name) => textOf(join(coreDir, "tests", name)).includes(needle));
    expect(offenders).toEqual([]);
  });

  it("kernel files import no engine file and stringPoolFor is in engine", () => {
    expect(importsOf(join(src, "context", "scope.ts"), "engine/")).toEqual([]);
    expect(importsOf(join(src, "utils", "string-pool.ts"), "engine/")).toEqual([]);
    expect(textOf(join(src, "utils", "string-pool.ts"))).not.toContain("stringPoolFor");
    const owners = sourcesUnder(join(src, "engine")).filter((file) =>
      /export function stringPoolFor\b/.test(textOf(file)),
    );
    expect(owners.length).toBe(1);
    // The depth counters live in kernel, next to the scope that raises them.
    const depth = sourcesUnder(join(src, "context")).filter((file) =>
      /export function enterSystemDepth\b/.test(textOf(file)),
    );
    expect(depth.length).toBe(1);
    expect(textOf(join(src, "engine", "engine-internals.ts"))).not.toMatch(
      /export function enterSystemDepth\b/,
    );
  });

  it("useEngine lives outside engine/context.ts", () => {
    const context = textOf(join(src, "engine", "context.ts"));
    expect(context).not.toMatch(/export function useEngine\b/);
    expect(context).not.toMatch(/export function asFullEngine\b/);
    expect(importsOf(join(src, "engine", "context.ts"), "engine-types")).toEqual([]);
    const owners = sourcesUnder(src).filter(
      (file) =>
        /export (?:function|const) useEngine\b|export \{ useEngine \}/.test(textOf(file)) &&
        /export function asFullEngine\b/.test(textOf(file)),
    );
    expect(owners.length).toBe(1);
    const index = textOf(join(src, "index.ts"));
    expect(index).toMatch(/\buseEngine\b/);
    expect(index).toMatch(/\basFullEngine\b/);
  });

  it("baseline holds no layers:@gwenjs/core row", () => {
    const baseline: unknown = JSON.parse(
      readFileSync(join(repoRoot, "architecture", "baseline.json"), "utf8"),
    );
    const rows =
      isRecord(baseline) && Array.isArray(baseline.entries)
        ? baseline.entries.filter(
            (entry) => isRecord(entry) && entry.rule === "layers:@gwenjs/core",
          )
        : [];
    expect(rows).toEqual([]);
  });
});
