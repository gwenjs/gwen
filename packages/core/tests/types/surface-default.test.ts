/**
 * The surface API names no physics type. `Exports` is the caller's type and defaults to the base
 * exports, and `WasmEngine` holds no physics member. The compiler proves it: a runtime check cannot
 * see a type, so each snippet is compiled against the core sources in one program and the test
 * asserts the diagnostics of each snippet. A line that holds is silent. Harness copied from
 * `packages/physics3d/tests/types/bridge-required.test.ts`.
 */
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

type Reported = { line: number; code: number };

// The type tests compile without Node types, so the file URL gives the package path (with no
// trailing slash, and no slash before a Windows drive letter).
const packageDir = decodeURIComponent(new URL("../..", import.meta.url).pathname)
  .replace(/^\/([A-Za-z]:)/, "$1")
  .replace(/\/$/, "");

const EQUAL =
  "type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;";

const snippets = {
  // `exports: []` gives the call no candidate for `Exports`: the default must be the base exports.
  defaults: [
    'import { defineWasmSurface, useWasmSurface } from "../../src/bridge/index.js";',
    'import type { WasmSurfaceSpec } from "../../src/bridge/index.js";',
    'import type { WasmEngineBase } from "../../src/engine/wasm-bridge-types.js";',
    EQUAL,
    'const spec = defineWasmSurface({ id: "base", exports: [], codePrefix: "BASE:" });',
    "export const specIsBase: Equal<typeof spec, WasmSurfaceSpec<WasmEngineBase>> = true;",
    'export const exportsIsBase: Equal<ReturnType<typeof useWasmSurface<WasmEngineBase>>["exports"], WasmEngineBase> = true;',
    "const bare = useWasmSurface(spec);",
    "export const bareIsBase: Equal<typeof bare.exports, WasmEngineBase> = true;",
    "interface Owned { owned_export(n: number): string }",
    'const owned = defineWasmSurface<Owned>({ id: "owned", exports: ["owned_export"], codePrefix: "OWNED:" });',
    "export const ownedSpec: Equal<typeof owned, WasmSurfaceSpec<Owned>> = true;",
  ],
  internal: [
    'import type { WasmEnginePhysics2D } from "../../src/bridge/wasm-bridge.js";',
    "export type Kept = WasmEnginePhysics2D;",
  ],
  // `create_entity` is a base export and `owned_export` is the caller's: the handle has both.
  owned: [
    'import { defineWasmSurface, useWasmSurface } from "../../src/bridge/index.js";',
    'import type { WasmEngineBase } from "../../src/engine/wasm-bridge-types.js";',
    EQUAL,
    "interface Owned { owned_export(n: number): string }",
    'const owned = defineWasmSurface<Owned>({ id: "owned", exports: ["owned_export"], codePrefix: "OWNED:" });',
    "const handle = useWasmSurface(owned);",
    'export const created: WasmEngineBase["create_entity"] = handle.exports.create_entity;',
    "export const custom: string = handle.exports.owned_export(1);",
    "export const both: Equal<typeof handle.exports, WasmEngineBase & Owned> = true;",
  ],
  // `create_entity` is a base export, not the caller's: the handle refuses it.
  ownedOnly: [
    'import { defineWasmSurface, useWasmSurface } from "../../src/bridge/index.js";',
    EQUAL,
    "interface Owned { owned_export(n: number): string }",
    'const owned = defineWasmSurface<Owned>({ id: "owned", exports: ["owned_export"], codePrefix: "OWNED:" });',
    "const handle = useWasmSurface(owned);",
    "// @ts-expect-error create_entity is a base export, not an Owned one",
    "export const created = handle.exports.create_entity;",
    "export const only: Equal<typeof handle.exports, Owned> = true;",
  ],
  engine: [
    'import type { WasmEngine } from "../../src/bridge/wasm-bridge.js";',
    'import type { WasmEngineBase } from "../../src/engine/wasm-bridge-types.js";',
    EQUAL,
    "export const sameAsBase: Equal<WasmEngine, WasmEngineBase> = true;",
    'export const noStep: "physics_step" extends keyof WasmEngine ? false : true = true;',
    'export const no3dStep: "physics3d_step" extends keyof WasmEngine ? false : true = true;',
  ],
} satisfies Record<string, string[]>;

type SnippetName = keyof typeof snippets;
const names: SnippetName[] = ["defaults", "internal", "owned", "ownedOnly", "engine"];
const snippetPath = (name: SnippetName): string => `${packageDir}/tests/types/__surface-${name}.ts`;

/** Compiles every snippet in one program, with the package tsconfig, and returns what each reports. */
function compileSnippets(): Map<SnippetName, Reported[]> {
  const config = ts.readConfigFile(`${packageDir}/tsconfig.json`, (file) => ts.sys.readFile(file));
  if (config.error)
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageDir);
  const options: ts.CompilerOptions = {
    ...parsed.options,
    noEmit: true,
    composite: false,
    declaration: false,
    declarationMap: false,
    sourceMap: false,
    // The snippets live outside `src`, and the sibling packages resolve to their sources.
    rootDir: ts.sys.resolvePath(`${packageDir}/../..`),
  };
  const texts = new Map<string, string>(
    names.map((name) => [snippetPath(name), snippets[name].join("\n")]),
  );
  const base = ts.createCompilerHost(options, true);
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (file) => texts.has(file) || base.fileExists(file),
    readFile: (file) => texts.get(file) ?? base.readFile(file),
    getSourceFile: (file, languageVersion, onError, shouldCreate) => {
      const text = texts.get(file);
      return text === undefined
        ? base.getSourceFile(file, languageVersion, onError, shouldCreate)
        : ts.createSourceFile(file, text, languageVersion);
    },
  };
  const program = ts.createProgram([...parsed.fileNames, ...texts.keys()], options, host);

  const reported = new Map<SnippetName, Reported[]>();
  for (const name of names) {
    const file = program.getSourceFile(snippetPath(name));
    if (file === undefined) throw new Error(`snippet ${name} is not in the program`);
    const diagnostics = [
      ...program.getSyntacticDiagnostics(file),
      ...program.getSemanticDiagnostics(file),
    ];
    reported.set(
      name,
      diagnostics
        .map((d) => ({
          line: file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
          code: d.code,
        }))
        .sort((a, b) => a.line - b.line || a.code - b.code),
    );
  }
  return reported;
}

describe("the surface API, compiled against the core sources", () => {
  let reported = new Map<SnippetName, Reported[]>();

  // One program for every snippet; building it type-loads the core sources.
  beforeAll(() => {
    reported = compileSnippets();
  }, 120_000);

  it("defineWasmSurface defaults to base exports", () => {
    expect(reported.get("defaults")).toEqual([]);
  });

  it("internal drops WasmEnginePhysics2D", () => {
    // The import line alone is refused. TS2305 says the module has no such member. TS2724 says the
    // same and names the 3D type as the closest one, while that type is still exported.
    const refused = reported.get("internal") ?? [];
    expect(refused.map((d) => d.line)).toEqual([1]);
    expect([2305, 2724]).toContain(refused[0]?.code);
  });

  it("caller-owned exports type keeps its members", () => {
    expect(reported.get("owned")).toEqual([]);
  });

  it("caller-owned handle refuses base members", () => {
    expect(reported.get("ownedOnly")).toEqual([]);
  });

  it("WasmEngine holds no physics member", () => {
    expect(reported.get("engine")).toEqual([]);
  });
});
