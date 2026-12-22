import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ENGINE_FLAGS = [
  "__GWEN_SCENES__",
  "__GWEN_SCENE_NAV__",
  "__GWEN_SCENE_STACK__",
  "__GWEN_SCENE_KEEPALIVE__",
  "__GWEN_SCENE_GUARDS__",
  "__GWEN_SCENE_PRELOAD__",
  "__GWEN_SCENE_HISTORY__",
  "__GWEN_SIM_HOLD__",
  "__GWEN_HIDDEN_HOLD__",
];

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts", "lib.esnext.disposable.d.ts"],
  types: [],
  strict: true,
  noEmit: true,
};

const MODULE = `import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "@fixture/audio", configKey: "audio" },
  features: [{ name: "audioTimeScale", flag: "__GWEN_AUDIO_TIMESCALE__" }],
  setup() {},
});
`;

/** Imports `@gwenjs/kit` only. The module flag is typed here, at module scope: no `flags.ts`. */
const RUNTIME = `import { featureDisabled } from "@gwenjs/kit";

declare const __GWEN_AUDIO_TIMESCALE__: boolean | undefined;

export const dev: boolean = typeof __GWEN_DEV__ !== "undefined" ? __GWEN_DEV__ : true;
export const scenes: boolean = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;
export const timeScale: boolean =
  typeof __GWEN_AUDIO_TIMESCALE__ !== "undefined" ? __GWEN_AUDIO_TIMESCALE__ : true;

export function followTimeScale(): void {
  if (!timeScale) throw featureDisabled("AUDIO", "audioTimeScale", "followTimeScale");
}
`;

function describeAll(diagnostics: readonly ts.Diagnostic[]): string[] {
  return diagnostics.map((diagnostic) => {
    const file =
      diagnostic.file === undefined ? "" : `${path.relative(repo, diagnostic.file.fileName)}: `;
    return `${file}TS${diagnostic.code} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`;
  });
}

// Both vitest projects load this file. Only the dev project builds dist/: two builds into one
// directory would race
describe("build flags", () => {
  let fixture = "";

  beforeAll(() => {
    if (!__GWEN_DEV__) return;
    // The test builds kit and schema itself: dist/ may not exist in a fresh checkout.
    const built = spawnSync("pnpm", ["--filter", "@gwenjs/kit...", "build"], {
      cwd: repo,
      encoding: "utf8",
    });
    expect(built.status, `${built.stdout}\n${built.stderr}`).toBe(0);
    for (const dts of ["packages/schema/dist/index.d.ts", "packages/kit/dist/index.d.ts"]) {
      expect(existsSync(path.join(repo, dts)), `${dts} was built`).toBe(true);
    }
    // A satellite outside the repo: kit and schema resolve through node_modules to their dist/.
    fixture = mkdtempSync(path.join(os.tmpdir(), "gwen-kit-flags-"));
    mkdirSync(path.join(fixture, "node_modules/@gwenjs"), { recursive: true });
    for (const name of ["kit", "schema"]) {
      symlinkSync(
        path.join(repo, "packages", name),
        path.join(fixture, "node_modules/@gwenjs", name),
      );
    }
    writeFileSync(path.join(fixture, "module.ts"), MODULE);
    writeFileSync(path.join(fixture, "runtime.ts"), RUNTIME);
  }, 300_000);

  afterAll(() => {
    if (fixture !== "") rmSync(fixture, { recursive: true, force: true });
  });

  it.runIf(__GWEN_DEV__)("kit-only fixture typechecks on the built types", () => {
    const program = ts.createProgram({
      rootNames: [path.join(fixture, "module.ts"), path.join(fixture, "runtime.ts")],
      options: {
        ...OPTIONS,
        skipLibCheck: true,
      },
    });
    expect(describeAll(ts.getPreEmitDiagnostics(program))).toEqual([]);
  });

  it.runIf(__GWEN_DEV__)("schema, kit and math share one program", () => {
    const schemaIndex = path.join(repo, "packages/schema/src/index.ts");
    const kitIndex = path.join(repo, "packages/kit/src/index.ts");
    const program = ts.createProgram({
      rootNames: [schemaIndex, kitIndex, path.join(repo, "packages/math/src/gwen-dev.d.ts")],
      options: {
        ...OPTIONS,
        paths: { "@gwenjs/schema": [schemaIndex] },
        skipLibCheck: false,
      },
    });
    const clashes = describeAll(
      ts.getPreEmitDiagnostics(program).filter((diagnostic) => diagnostic.code === 2451),
    );
    expect(clashes).toEqual([]);
    const kitSource = program.getSourceFile(kitIndex);
    expect(kitSource, "the program holds kit src").toBeDefined();
    if (kitSource === undefined) return;
    const inScope = program.getTypeChecker().getSymbolsInScope(kitSource, ts.SymbolFlags.Variable);
    const declared = new Map(inScope.map((symbol) => [symbol.name, symbol.declarations?.length]));
    for (const flag of ENGINE_FLAGS) {
      expect(declared.get(flag), `${flag} is declared once`).toBe(1);
    }
  });

  it.runIf(__GWEN_DEV__)("the 3D pose flag is declared once", () => {
    const schemaIndex = path.join(repo, "packages/schema/src/index.ts");
    const kitIndex = path.join(repo, "packages/kit/src/index.ts");
    const program = ts.createProgram({
      rootNames: [schemaIndex, kitIndex],
      options: { ...OPTIONS, paths: { "@gwenjs/schema": [schemaIndex] }, skipLibCheck: true },
    });
    const kitSource = program.getSourceFile(kitIndex);
    expect(kitSource, "the program holds kit src").toBeDefined();
    if (kitSource === undefined) return;
    const flag = program
      .getTypeChecker()
      .getSymbolsInScope(kitSource, ts.SymbolFlags.Variable)
      .find((symbol) => symbol.name === "__GWEN_POSE3D__");
    expect(flag?.declarations?.map((declaration) => declaration.getText())).toEqual([
      "__GWEN_POSE3D__: boolean | undefined",
    ]);
  });
});
