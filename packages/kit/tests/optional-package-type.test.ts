/** @file `optionalModule` takes the package of its slot: compiled with `tsc` against the sources. */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const SOURCE = `import { optionalModule, type GwenModuleCall } from "@gwenjs/kit/module";
import type { GwenOptionalSlot } from "@gwenjs/schema";

declare const load: () => Promise<GwenModuleCall>;

export const named: string = optionalModule(load, { package: "fix-camera" }).package;
export const bare = optionalModule(load);
export const raw: GwenOptionalSlot = { kind: "gwen:optional-slot", load };
`;

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** Each error of `source`, as the start of its line and its code. */
function errorsOf(source: string): string[] {
  const folder = mkdtempSync(path.join(os.tmpdir(), "gwen-optional-package-"));
  folders.push(folder);
  const file = path.join(folder, "kit.ts");
  writeFileSync(file, source);
  const program = ts.createProgram({
    rootNames: [file, path.join(repo, "packages/math/src/gwen-dev.d.ts")],
    options: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.esnext.disposable.d.ts"],
      types: [],
      strict: true,
      exactOptionalPropertyTypes: true,
      noEmit: true,
      skipLibCheck: true,
      paths: {
        "@gwenjs/kit/module": [path.join(repo, "packages/kit/src/module/index.ts")],
        "@gwenjs/schema": [path.join(repo, "packages/schema/src/index.ts")],
      },
    },
  });
  const own = program.getSourceFile(file);
  return ts.getPreEmitDiagnostics(program, own).map((diagnostic) => {
    const at = own?.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line ?? 0;
    const name = source.split("\n")[at]?.split(/[:=]/)[0]?.trim() ?? "";
    return `${name} TS${diagnostic.code}`;
  });
}

describe("the package of an optional slot", () => {
  it("a slot without its package is a type error", { timeout: 60_000 }, () => {
    // TS2554: an argument is missing. TS2741: a property is missing.
    expect(errorsOf(SOURCE)).toEqual(["export const bare TS2554", "export const raw TS2741"]);
  });
});
