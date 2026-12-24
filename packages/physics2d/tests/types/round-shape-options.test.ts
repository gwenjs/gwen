/**
 * The 2D options and the handle of `useSphereCollider` and `useCapsuleCollider`, and the 3D
 * collider options they leave alone, proven by the TypeScript compiler: each snippet is compiled
 * against the physics2d sources, and the test asserts the diagnostic code on each line.
 */
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";
import { createPackageProgram, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

/** One snippet line, and the diagnostic code TypeScript must report on it (none when absent). */
type SnippetLine = readonly [source: string, code?: number];
type Reported = { line: number; code: number };

const all =
  "offsetX: 1, offsetY: 1, sensor: true, friction: 1, restitution: 1, oneWay: true, layer: 1, mask: 1";
/** The names every 3D collider option bag has. */
const shared =
  '"layer" | "mask" | "isSensor" | "material" | "offsetX" | "offsetY" | "offsetZ" | "friction" | "restitution"';
const names = 'import { useCapsuleCollider, useSphereCollider } from "../../src/index.js";';

const snippets = {
  accepted: [
    [names],
    ['import type { CapsuleColliderHandle, SphereColliderHandle } from "../../src/index.js";'],
    [
      'import type { BodyCollider, BoxColliderOptions, CapsuleColliderOptions, SphereColliderOptions } from "@gwenjs/physics-core";',
    ],
    [`const sphere: SphereColliderHandle = useSphereCollider({ radius: 1, ${all} });`],
    [
      `const capsule: CapsuleColliderHandle = useCapsuleCollider({ radius: 1, height: 2, ${all} });`,
    ],
    ["type Handle = BodyCollider & { readonly colliderId: number };"],
    ["export const handles: Handle[] = [sphere, capsule];"],
    ["export const flags: boolean[] = [sphere.isSensor, capsule.isSensor];"],
    ["type Same<A, B> = [A, B] extends [B, A] ? true : false;"],
    [`type Shared = ${shared};`],
    ['export const box: Same<keyof BoxColliderOptions<"3d">, Shared | "w" | "h" | "d"> = true;'],
    ['export const ball: Same<keyof SphereColliderOptions<"3d">, Shared | "radius"> = true;'],
    [
      'export const rod: Same<keyof CapsuleColliderOptions<"3d">, Shared | "radius" | "height" | "axis"> = true;',
    ],
  ],
  // 2353: an object literal has a property the type does not. 2561: the same, with a near name.
  refused: [
    [names],
    ["useSphereCollider({ radius: 1, isSensor: true });", 2561],
    ['useSphereCollider({ radius: 1, material: "ice" });', 2353],
    ["useCapsuleCollider({ radius: 1, height: 2, isSensor: true });", 2561],
    ['useCapsuleCollider({ radius: 1, height: 2, material: "ice" });', 2353],
  ],
} satisfies Record<string, SnippetLine[]>;

const files = Object.entries(snippets).map(([name, lines]) => ({
  name,
  path: `${packageDir}/tests/types/__round-shape-${name}.ts`,
  text: lines.map(([source]) => source).join("\n"),
  expected: lines.flatMap(([, code], index) =>
    code === undefined ? [] : [{ line: index + 1, code }],
  ),
}));

/** Compiles every snippet in one program over the package sources, and returns what each reports. */
function compileSnippets(): Record<string, Reported[]> {
  const sources = createPackageProgram(packageDir);
  const options = sources.getCompilerOptions();
  const base = ts.createCompilerHost(options, true);
  const textOf = (file: string) => files.find((snippet) => snippet.path === file)?.text;
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (file) => textOf(file) !== undefined || base.fileExists(file),
    readFile: (file) => textOf(file) ?? base.readFile(file),
    getSourceFile: (file, languageVersion, onError, shouldCreate) => {
      const text = textOf(file);
      return text === undefined
        ? base.getSourceFile(file, languageVersion, onError, shouldCreate)
        : ts.createSourceFile(file, text, languageVersion);
    },
  };
  const roots = [...sources.getRootFileNames(), ...files.map((snippet) => snippet.path)];
  const program = ts.createProgram(roots, options, host);
  return Object.fromEntries(
    files.map(({ name, path }) => {
      const file = program.getSourceFile(path);
      if (file === undefined) throw new Error(`snippet ${name} is not in the program`);
      const found = [
        ...program.getSyntacticDiagnostics(file),
        ...program.getSemanticDiagnostics(file),
      ].map((d) => ({
        line: file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
        code: d.code,
      }));
      return [name, found.sort((a, b) => a.line - b.line || a.code - b.code)];
    }),
  );
}

describe("2D round shape options, compiled against the physics2d sources", () => {
  let reported: Record<string, Reported[]> = {};

  // One program for every snippet; building it type-loads the package sources.
  beforeAll(() => {
    reported = compileSnippets();
  }, 60_000);

  it("2D options", () => {
    expect(reported).toEqual(
      Object.fromEntries(files.map(({ name, expected }) => [name, expected])),
    );
  });
});
