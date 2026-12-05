/**
 * The calls useMeshCollider refuses, proven by the TypeScript compiler. A call-signature check
 * cannot see an excess key or an extra argument, so each snippet is compiled against the
 * physics3d sources in one program, and the test asserts the diagnostic code on each line.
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

const header: SnippetLine[] = [
  ['import { preloadMeshCollider, useMeshCollider } from "../../src/index.js";'],
  ['import type { MeshColliderOptions, PreloadedBvhHandle } from "../../src/index.js";'],
  ['const handle: PreloadedBvhHandle = preloadMeshCollider("bvh-1.bin");'],
  ["const vertices = new Float32Array(0);"],
  ["const indices = new Uint32Array(0);"],
];

// 2769: no overload of useMeshCollider takes the arguments. One refused call per line.
const snippets = {
  refused: [
    ...header,
    ["declare const path: string;"],
    ["declare const either: MeshColliderOptions | PreloadedBvhHandle;"],
    // The mesh was chosen when the file was baked.
    ['useMeshCollider(handle, { mesh: "T" });', 2769],
    // The geometry is in the baked file.
    ["useMeshCollider(handle, { vertices });", 2769],
    ["useMeshCollider(handle, { indices });", 2769],
    // The handle gives the url.
    ['useMeshCollider(handle, { __bvhUrl: "x.bin" });', 2769],
    // The options form takes one argument.
    ["useMeshCollider({ vertices }, { friction: 1 });", 2769],
    // The second argument of the handle form is an options object.
    ['useMeshCollider(handle, "x");', 2769],
    // A string variable cannot be baked.
    ["useMeshCollider(path);", 2769],
    // Each form is its own overload: none takes the union.
    ["useMeshCollider(either);", 2769],
  ],
  // preloadMeshCollider takes a GlbPath with an optional mesh, or a plain url with no options.
  preloadRefused: [
    ...header,
    ["declare const path: string;"],
    // A plain url has no mesh to choose.
    ['preloadMeshCollider("/bvh/a.bin", { mesh: "T" });', 2345],
    // The mesh is the only option.
    ['preloadMeshCollider("./a.glb", { friction: 1 });', 2353],
    ['preloadMeshCollider("./a.glb", "x");', 2559],
    ['preloadMeshCollider("./a.glb", { mesh: 1 });', 2322],
    // A string variable is a plain url.
    ['preloadMeshCollider(path, { mesh: "T" });', 2345],
  ],
  preloadAccepted: [
    ...header,
    ["declare const path: string;"],
    ['preloadMeshCollider("./a.glb");'],
    ['preloadMeshCollider("../a.glb", { mesh: "T" });'],
    ['preloadMeshCollider("./a.glb", {});'],
    ['preloadMeshCollider("/bvh/a.bin");'],
    ["preloadMeshCollider(path);"],
    ['useMeshCollider(preloadMeshCollider("./a.glb"));'],
  ],
  accepted: [
    ...header,
    ["useMeshCollider(handle);"],
    ['useMeshCollider(handle, { friction: 1, layer: "ground", isSensor: true });'],
    ["useMeshCollider(handle, {});"],
    ["useMeshCollider({ vertices, indices });"],
    ['useMeshCollider("./a.glb", { mesh: "T" });'],
    ["export const options: MeshColliderOptions = { vertices };"],
  ],
  // placeholder and prebake were options nothing read. The options form and a direct
  // assignment refuse them. The handle and path forms already did.
  deadOptions: [
    ...header,
    ["useMeshCollider({ vertices, indices, prebake: false });", 2769],
    [
      "useMeshCollider({ vertices, indices, placeholder: { halfX: 1, halfY: 1, halfZ: 1 } });",
      2769,
    ],
    ["export const withPrebake: MeshColliderOptions = { vertices, prebake: false };", 2353],
    [
      "export const withPlaceholder: MeshColliderOptions = { vertices, placeholder: { halfX: 1, halfY: 1, halfZ: 1 } };",
      2353,
    ],
    ["useMeshCollider(handle, { prebake: false });", 2769],
    ['useMeshCollider("./a.glb", { placeholder: { halfX: 1, halfY: 1, halfZ: 1 } });', 2769],
    // Every other option of the options form stays accepted, an explicit 0 included.
    [
      'useMeshCollider({ vertices, indices, isSensor: true, layer: "ground", mask: [1, "wall"], offsetX: 0, offsetY: 0, offsetZ: 0, friction: 0, restitution: 0, material: "ice" });',
    ],
  ],
} satisfies Record<string, SnippetLine[]>;

type SnippetName = keyof typeof snippets;
const names: SnippetName[] = [
  "refused",
  "accepted",
  "preloadRefused",
  "preloadAccepted",
  "deadOptions",
];
const snippetPath = (name: SnippetName): string =>
  `${packageDir}/tests/types/__mesh-collider-${name}.ts`;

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

describe("useMeshCollider refusals, compiled against the physics3d sources", () => {
  let reported = new Map<SnippetName, Reported[]>();

  // One program for every snippet; building it type-loads the package sources.
  beforeAll(() => {
    reported = compileSnippets();
  }, 60_000);

  it("the handle form and the other forms compile with no diagnostic", () => {
    expect(reported.get("accepted")).toEqual([]);
  });

  it("useMeshCollider refuses what a baked mesh cannot take, with the exact diagnostic per line", () => {
    expect(reported.get("refused")).toEqual(expectedOf("refused"));
  });

  it("preloadMeshCollider refuses a mesh option on a plain url and any other option, with the exact diagnostic per line", () => {
    expect(reported.get("preloadRefused")).toEqual(expectedOf("preloadRefused"));
  });

  it("the preloadMeshCollider path and url forms compile with no diagnostic", () => {
    expect(reported.get("preloadAccepted")).toEqual([]);
  });

  it("MeshColliderOptions has no placeholder and no prebake: every form refuses both, with the exact diagnostic per line", () => {
    expect(reported.get("deadOptions")).toEqual(expectedOf("deadOptions"));
  });
});
