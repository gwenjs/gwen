/**
 * @file The scene entry does not export the old scene types, and a scene is not callable.
 *
 * `scripts/check-diff-hygiene.mjs` refuses an added `ts-expect-error`, so the type errors are read from
 * the TypeScript compiler: one in-memory file imports `SceneDefinition` and `SceneRegistry` from the
 * scene entry and calls a scene, and the test lists the diagnostics of that file.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PROBE = path.join(coreRoot, "tests/scene/__scene-exports-probe__.ts");
// TS2305: the module has no exported member. TS2349: this expression is not callable.
const NO_EXPORTED_MEMBER = 2305;
const NOT_CALLABLE = 2349;

/** The diagnostics of `source`, a file next to the scene tests, as `<code> <message>`. */
function diagnosticsOf(source: string): string[] {
  const configPath = path.join(coreRoot, "tsconfig.test.json");
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, coreRoot);
  const host = ts.createCompilerHost(parsed.options);
  const sourceFile = ts.createSourceFile(PROBE, source, ts.ScriptTarget.ES2022, true);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (file, ...rest) =>
    path.resolve(file) === PROBE ? sourceFile : getSourceFile(file, ...rest);
  const program = ts.createProgram({ rootNames: [PROBE], options: parsed.options, host });
  return ts
    .getPreEmitDiagnostics(program, sourceFile)
    .map(
      (d) =>
        `${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, " ").replace(/\s+/g, " ")}`,
    );
}

describe("the scene entry", () => {
  it("importing SceneDefinition or SceneRegistry from the scene entry is a type error, calling a scene is one too", () => {
    const entry = "../../src/scene/index.js";
    const diagnostics = diagnosticsOf(
      [
        `import { defineScene } from "${entry}";`,
        `import type { SceneFactory } from "${entry}";`,
        `import type { SceneDefinition } from "${entry}";`,
        `import type { SceneRegistry } from "${entry}";`,
        `export const scene: SceneFactory = defineScene("Probe", () => {});`,
        `export const called = scene({ register: () => {} });`,
        `export type Kept = [SceneDefinition, SceneRegistry];`,
      ].join("\n"),
    );

    expect({
      notExported: diagnostics.filter((d) => d.startsWith(`${NO_EXPORTED_MEMBER} `)).sort(),
      notCallable: diagnostics.filter((d) => d.startsWith(`${NOT_CALLABLE} `)),
    }).toEqual({
      notExported: [
        `${NO_EXPORTED_MEMBER} Module '"../../src/scene/index.js"' has no exported member 'SceneDefinition'.`,
        `${NO_EXPORTED_MEMBER} Module '"../../src/scene/index.js"' has no exported member 'SceneRegistry'.`,
      ],
      notCallable: [
        `${NOT_CALLABLE} This expression is not callable. Type 'SceneFactory<string>' has no call signatures.`,
      ],
    });
  }, 120_000);
});
