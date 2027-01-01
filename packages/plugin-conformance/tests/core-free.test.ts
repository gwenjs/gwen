import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  allowedInSource,
  allowedInTests,
  importSpecifiers,
  offenders,
  walkScripts,
} from "./helpers/import-scan.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docsCheckRoot = path.resolve(packageRoot, "../docs-check");

const skipForTests = (root: string) => (absolute: string) => {
  const name = path.basename(absolute);
  return (
    name === "node_modules" ||
    name === "dist" ||
    absolute === path.join(root, "src") ||
    absolute === path.join(root, "tests", "fixtures")
  );
};

describe("core-free packages", () => {
  it("every file under src imports no core path and no #gwen entry but the testing entry", () => {
    // Scanner samples: one per import form, then a string and a `#gwen/` sample.
    const bad = (text: string): string[] =>
      importSpecifiers(text).filter((s) => !allowedInSource(s));
    expect(bad('import { a } from "@gwenjs/core";')).toEqual(["@gwenjs/core"]);
    expect(bad('import type { A } from "@gwenjs/core/actor";')).toEqual(["@gwenjs/core/actor"]);
    expect(bad('const m = await import("@gwenjs/core/node");')).toEqual(["@gwenjs/core/node"]);
    expect(bad('export { a } from "@gwenjs/core";')).toEqual(["@gwenjs/core"]);
    expect(bad('const m = require("@gwenjs/core");')).toEqual(["@gwenjs/core"]);
    expect(bad('type E = import("@gwenjs/core").GwenEngine;')).toEqual(["@gwenjs/core"]);
    expect(bad('import { a } from "@gwenjs/core/testing";')).toEqual([]);
    expect(bad('const s = "@gwenjs/core";')).toEqual([]);
    expect(bad('import { a } from "#gwen/core";')).toEqual(["#gwen/core"]);

    const files = walkScripts(path.join(packageRoot, "src"), () => false);
    expect(files.length).toBeGreaterThan(0);
    // The pages run in a game: they alone import these engine entries
    const pages = ["drawing-page.ts", "hud-page.ts", "clock-page.ts", "backdrop-page.ts"].map(
      (name) => path.join(packageRoot, "src", name),
    );
    const inGame = ["#gwen/actor", "#gwen/scene", "#gwen/system"];
    expect(offenders(pages, (s) => inGame.includes(s) || allowedInSource(s))).toEqual([]);
    const others = files.filter((file) => !pages.includes(file));
    expect(offenders(others, allowedInSource)).toEqual([]);
  });

  it("tests and helpers of both packages import only testing and node from core, fixture trees skipped", () => {
    const files = [packageRoot, docsCheckRoot].flatMap((root) =>
      walkScripts(root, skipForTests(root)),
    );
    expect(files.length).toBeGreaterThan(0);
    expect(offenders(files, allowedInTests)).toEqual([]);
  });

  it("the fixture parameter of the runtime spec is the engine type of RealEngineHandle", () => {
    // Red part: the declaration text names the engine through the testing entry (AST, not a regex).
    const typesPath = path.join(packageRoot, "src", "runtime", "types.ts");
    const typesText = readFileSync(typesPath, "utf8");
    const typesFile = ts.createSourceFile(typesPath, typesText, ts.ScriptTarget.Latest, true);
    const fixtureParameters: string[] = [];
    const engineImports: string[] = [];
    const gwenEngineNames: string[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && node.text === "GwenEngine") gwenEngineNames.push(node.text);
      if (
        ts.isPropertySignature(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === "fixture" &&
        node.type !== undefined &&
        ts.isFunctionTypeNode(node.type)
      ) {
        fixtureParameters.push(
          node.type.parameters.map((p) => p.type?.getText(typesFile)).join(","),
        );
      }
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === "@gwenjs/core/testing"
      ) {
        engineImports.push(node.importClause?.getText(typesFile) ?? "");
      }
      ts.forEachChild(node, visit);
    };
    visit(typesFile);
    expect(fixtureParameters).toEqual(['RealEngineHandle["engine"]']);
    expect(engineImports).toEqual(["type { RealEngineHandle }"]);
    expect(gwenEngineNames).toEqual([]);
    expect(importSpecifiers(typesText).filter((s) => !allowedInSource(s))).toEqual([]);

    // Guard part (green on the base): the type equals the engine of RealEngineHandle.
    // The probe lives in memory next to the tests; the checker resolves it like a test file.
    const probePath = path.join(packageRoot, "tests", "__fixture-type-probe.ts");
    const probe = [
      'import type { RealEngineHandle } from "@gwenjs/core/testing";',
      'import type { PluginConformanceSpec } from "../src/runtime/types.js";',
      "type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2",
      "  ? (<T>() => T extends B ? 1 : 2) extends <T>() => T extends A ? 1 : 2",
      "    ? true",
      "    : false",
      "  : false;",
      'type FixtureEngine = Parameters<NonNullable<PluginConformanceSpec["fixture"]>>[0];',
      'export const sameEngine: Same<FixtureEngine, RealEngineHandle["engine"]> = true;',
      "export const spec: PluginConformanceSpec = {",
      '  packageName: "probe",',
      '  factories: [{ export: "probe" }],',
      "  fixture: (engine) => {",
      "    engine.getStats();",
      "  },",
      "};",
      "",
    ].join("\n");

    const configPath = path.join(packageRoot, "tsconfig.test.json");
    const read = ts.readConfigFile(configPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, packageRoot);
    const options: ts.CompilerOptions = { ...parsed.options, noEmit: true };
    const host = ts.createCompilerHost(options);
    const realGetSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (fileName, languageVersion, ...rest) =>
      path.resolve(fileName) === probePath
        ? ts.createSourceFile(fileName, probe, languageVersion, true)
        : realGetSourceFile(fileName, languageVersion, ...rest);
    const realFileExists = host.fileExists.bind(host);
    host.fileExists = (fileName) =>
      path.resolve(fileName) === probePath || realFileExists(fileName);

    const program = ts.createProgram([probePath], options, host);
    const probeFile = program.getSourceFile(probePath);
    expect(probeFile).toBeDefined();
    const messages = ts
      .getPreEmitDiagnostics(program, probeFile)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    expect(messages).toEqual([]);
  });
});
