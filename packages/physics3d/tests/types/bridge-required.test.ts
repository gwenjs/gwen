/**
 * Every physics3d bridge export is required, proven by the TypeScript compiler. A runtime check
 * cannot see that a call needs a guard, or that a literal bridge may omit an export, so each
 * snippet is compiled against the physics3d sources in one program, and the test asserts the
 * diagnostic code on each line. Harness copied from `removed-surface.test.ts`.
 */
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

/** One snippet line, and the diagnostic code TypeScript must report on it (none when absent). */
type SnippetLine = readonly [source: string, code?: number];
type Reported = { line: number; code: number };

// The type tests compile without Node types, so the file URL gives the package path (with no
// trailing slash, and no slash before a Windows drive letter).
const packageDir = decodeURIComponent(new URL("../..", import.meta.url).pathname)
  .replace(/^\/([A-Za-z]:)/, "$1")
  .replace(/\/$/, "");

const snippets = {
  // A call needs no guard: 2722 is "Cannot invoke an object which is possibly 'undefined'". A
  // literal that lacks exports is refused: 2740 is "missing the following properties ... and N more".
  pluginBridge: [
    ['import type { Physics3DWasmBridge } from "../../src/plugin/bridge.js";'],
    ["declare const bridge: Physics3DWasmBridge;"],
    ["export const added: boolean = bridge.physics3d_add_force(0, 0, 0, 0);"],
    [
      "export const found: Float32Array = bridge.physics3d_cast_ray(0, 0, 0, 0, 0, 1, 1, 0, 0, true);",
    ],
    ["export const partial: Physics3DWasmBridge = { physics3d_init() {} };", 2740],
  ],
  // The literal twin is not pinned for the core type: it lists 16 required members, so a literal
  // is refused on the base too and the line could not tell the two sides apart.
  coreBridge: [
    ['import type { WasmEnginePhysics3D } from "@gwenjs/core/internal";'],
    ["declare const engine: WasmEnginePhysics3D;"],
    ["export const added: boolean = engine.physics3d_add_force(0, 0, 0, 0);"],
    [
      "export const found: Float32Array = engine.physics3d_cast_ray(0, 0, 0, 0, 0, 1, 1, 0, 0, true);",
    ],
  ],
  // The runtime shape: getLinearMemory, getEntityGeneration, allocSharedBuffer and
  // freeSharedBuffer are required, as in core.
  runtime: [
    [
      'import type { Physics3DBridgeRuntime, Physics3DWasmBridge } from "../../src/plugin/bridge.js";',
    ],
    ["declare const runtime: Physics3DBridgeRuntime;"],
    ["declare const bridge: Physics3DWasmBridge;"],
    ["export const memory: WebAssembly.Memory | null = runtime.getLinearMemory();"],
    ["export const generation: number | undefined = runtime.getEntityGeneration(0);"],
    ["export const scratch: number = runtime.allocSharedBuffer(64);"],
    ["runtime.freeSharedBuffer(scratch, 64);"],
    [
      'export const partial: Physics3DBridgeRuntime = { variant: "physics3d", getPhysicsBridge: () => bridge };',
      2739,
    ],
  ],
} satisfies Record<string, SnippetLine[]>;

type SnippetName = keyof typeof snippets;
const names: SnippetName[] = ["pluginBridge", "coreBridge", "runtime"];
const snippetPath = (name: SnippetName): string =>
  `${packageDir}/tests/types/__bridge-required-${name}.ts`;

/** The diagnostic each snippet line must carry, as (1-based line, code). */
function expectedOf(name: SnippetName): Reported[] {
  return snippets[name].flatMap(([, code], index) =>
    code === undefined ? [] : [{ line: index + 1, code }],
  );
}

/** Compiles every snippet in one program, with the package tsconfig, and returns what each reports. */
function compileSnippets(): Map<SnippetName, Reported[]> {
  const config = ts.readConfigFile(`${packageDir}/tsconfig.json`, (file) => ts.sys.readFile(file));
  if (config.error)
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageDir);
  // Same overrides as tsconfig.test.json: the snippets live outside `src`, nothing is emitted.
  const options: ts.CompilerOptions = {
    ...parsed.options,
    noEmit: true,
    composite: false,
    declaration: false,
    declarationMap: false,
    sourceMap: false,
  };
  const texts = new Map<string, string>(
    names.map((name) => [snippetPath(name), snippets[name].map(([source]) => source).join("\n")]),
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

describe("physics3d bridge exports, compiled against the physics3d sources", () => {
  let reported = new Map<SnippetName, Reported[]>();

  // One program for every snippet; building it type-loads the package sources.
  beforeAll(() => {
    reported = compileSnippets();
  }, 60_000);

  it("an export is called with no guard and a bridge that lacks one is refused, with the exact diagnostic per line", () => {
    expect({
      pluginBridge: reported.get("pluginBridge"),
      coreBridge: reported.get("coreBridge"),
      runtime: reported.get("runtime"),
    }).toEqual({
      pluginBridge: expectedOf("pluginBridge"),
      coreBridge: expectedOf("coreBridge"),
      runtime: expectedOf("runtime"),
    });
  });
});
