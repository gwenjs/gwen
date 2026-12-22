/** The router reload path is gone from `@gwenjs/vite`: no source code, no table row, no page row. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { BUILT_IN_UNITS } from "../src/pipeline/registry";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const SRC = path.join(repo, "packages/vite/src");
const ROUTER_RELOAD = /HMR_ROUTER_CHANGED|router-changed/;
const ROUTER_NAME = /defineSceneRouter|scene-router|sceneRouter/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(file) : [file];
  });
}

function textOf(file: string): string {
  return readFileSync(path.join(repo, file), "utf8");
}

describe("the router reload path is gone from the vite package", () => {
  it("the vite sources hold no router reload code", () => {
    const hits = sourceFiles(SRC)
      .filter((file) => ROUTER_RELOAD.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(repo, file));
    expect(hits).toEqual([]);
  });

  it("the error table, both error pages and both vite pages hold no HMR_ROUTER_CHANGED row", () => {
    const hits = [
      "packages/vite/errors.table.json",
      "docs/api/errors.md",
      "docs/fr/api/errors.md",
      "docs/api/vite.md",
      "docs/fr/api/vite.md",
    ].filter((file) => /HMR_ROUTER_CHANGED|vite-hmr-router-changed/.test(textOf(file)));
    expect(hits).toEqual([]);
  });
});

const PROBE = path.join(repo, "packages/vite/tests/__option-probe.ts");

/** The semantic diagnostics of one in-memory file that calls `gwenVitePlugin` with `options`. */
function optionDiagnostics(options: string): string[] {
  const text = `import { gwenVitePlugin } from "./../src/plugins/index";\ngwenVitePlugin(${options});\n`;
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  };
  const host = ts.createCompilerHost(compilerOptions);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.readFile = (file) => (file === PROBE ? text : readFile(file));
  host.fileExists = (file) => file === PROBE || fileExists(file);
  host.getSourceFile = (file, languageVersion, onError, shouldCreate) =>
    file === PROBE
      ? ts.createSourceFile(file, text, languageVersion, true)
      : getSourceFile(file, languageVersion, onError, shouldCreate);
  const program = ts.createProgram([PROBE], compilerOptions, host);
  const source = program.getSourceFile(PROBE);
  if (source === undefined) throw new Error("the probe file is not in the program");
  return program
    .getSemanticDiagnostics(source)
    .map(
      (diagnostic) =>
        `TS${diagnostic.code} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`,
    );
}

describe("the scene router name unit is gone from the vite package", () => {
  it("gwenVitePlugin rejects the sceneRouter option with a type error", () => {
    expect(optionDiagnostics("{ layout: {} }")).toEqual([]);
    const rejected = optionDiagnostics("{ sceneRouter: {} }");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/^TS2353 .*sceneRouter.*GwenViteOptions/);
  }, 120_000);

  it("the built-in units hold no gwen:scene-router-name", () => {
    expect(BUILT_IN_UNITS.map((unit) => unit.name)).toEqual([
      "gwen:async-context",
      "gwen:system-name",
      "gwen:actor-name",
      "gwen:prefab-name",
      "gwen:layout-name",
      "gwen:query-hoist",
      "gwen:hot-path-warn",
    ]);
  });

  it("the vite sources hold no scene router name code", () => {
    const hits = sourceFiles(SRC)
      .filter((file) => ROUTER_NAME.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(repo, file));
    expect(hits).toEqual([]);
  });

  it("the scene-router-name fixture directory is gone", () => {
    expect(existsSync(path.join(repo, "packages/vite/tests/fixtures/scene-router-name"))).toBe(
      false,
    );
  });
});
