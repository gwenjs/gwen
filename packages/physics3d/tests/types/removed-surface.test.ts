/**
 * The physics3d surface that no WASM build implements is gone, proven by the TypeScript compiler.
 * A runtime check cannot see an extra argument or a property that is only declared, so each
 * snippet is compiled against the physics3d sources in one program, and the test asserts the
 * diagnostic code on each line. Harness copied from `mesh-collider-refusals.test.ts`.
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
  // 2554: expected 1 argument, got 2. The slot index fed a Rust export that no build has.
  slotRegistration: [
    [
      'import type { OverlapOpts, Physics3DAPI, RaycastOpts, ShapeCastOpts } from "../../src/types/index.js";',
    ],
    ["declare const physics: Physics3DAPI;"],
    ["declare const ray: RaycastOpts;"],
    ["declare const cast: ShapeCastOpts;"],
    ["declare const overlap: OverlapOpts;"],
    ["physics.registerRaycastSlot(ray);"],
    ["physics.registerShapeCastSlot(cast);"],
    ["physics.registerOverlapSlot(overlap);"],
    ["physics.registerRaycastSlot(ray, 0);", 2554],
    ["physics.registerShapeCastSlot(cast, 0);", 2554],
    ["physics.registerOverlapSlot(overlap, 0);", 2554],
  ],
  // 2339: the property does not exist on the type. No build exports these members.
  bridgeMembers: [
    ['import type { Physics3DWasmBridge } from "../../src/plugin/bridge.js";'],
    ["declare const bridge: Physics3DWasmBridge;"],
    ["export const addBody = bridge.physics3d_add_body;"],
    ["export const raycastSlot = bridge.physics3d_add_raycast_slot;", 2339],
    ["export const shapecastSlot = bridge.physics3d_add_shapecast_slot;", 2339],
    ["export const overlapSlot = bridge.physics3d_add_overlap_slot;", 2339],
    ["export const memory = bridge.memory;", 2339],
  ],
  // 2353: object literal may only specify known properties. The Rust export takes no cone limit.
  ballJointOpts: [
    ['import type { JointOptsBase, Physics3DAPI } from "../../src/types/index.js";'],
    ["declare const physics: Physics3DAPI;"],
    ['declare const bodyA: JointOptsBase["bodyA"];'],
    ['declare const bodyB: JointOptsBase["bodyB"];'],
    ["physics.addBallJoint({ bodyA, bodyB });"],
    ["physics.addBallJoint({ bodyA, bodyB, coneAngle: 1 });", 2353],
  ],
} satisfies Record<string, SnippetLine[]>;

type SnippetName = keyof typeof snippets;
const names: SnippetName[] = ["slotRegistration", "bridgeMembers", "ballJointOpts"];
const snippetPath = (name: SnippetName): string =>
  `${packageDir}/tests/types/__removed-surface-${name}.ts`;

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

describe("physics3d surface that no build implements, compiled against the physics3d sources", () => {
  let reported = new Map<SnippetName, Reported[]>();

  // One program for every snippet; building it type-loads the package sources.
  beforeAll(() => {
    reported = compileSnippets();
  }, 60_000);

  it("registerRaycastSlot, registerShapeCastSlot and registerOverlapSlot take the options alone, with the exact diagnostic per line", () => {
    expect(reported.get("slotRegistration")).toEqual(expectedOf("slotRegistration"));
  });

  it("Physics3DWasmBridge has no slot export and no memory property, with the exact diagnostic per line", () => {
    expect(reported.get("bridgeMembers")).toEqual(expectedOf("bridgeMembers"));
  });

  it("BallJointOpts has no coneAngle, with the exact diagnostic per line", () => {
    expect(reported.get("ballJointOpts")).toEqual(expectedOf("ballJointOpts"));
  });
});
