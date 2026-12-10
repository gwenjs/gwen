/**
 * The WASM bridge files live in `src/bridge/`. The five `src/engine/wasm-*.ts` paths stay as named
 * re-export files. Every file is read as text with the TypeScript parser; the name lists below are the
 * names each base file exported.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const srcRoot = path.join(repoRoot, "packages/core/src");

/** Names each moved file exported on the base, values and types. */
const BRIDGE_FILES: Readonly<Record<string, readonly string[]>> = {
  "wasm-bridge.ts": [
    "CoreVariant",
    "WasmEntityId",
    "GwenCoreWasm",
    "WasmEngineBase",
    "WasmEngine",
    "InitWasmOptions",
    "WasmBridge",
    "toGwenWasmError",
    "poisonWasmBridge",
    "WasmBridgeImpl",
    "getWasmBridge",
  ],
  "wasm-bridge-types.ts": [
    "CoreVariant",
    "WasmEntityId",
    "GwenCoreWasm",
    "WasmEngineBase",
    "WasmEngine",
    "GwenCoreGlueInstance",
    "GwenCoreGlueFactoryModule",
    "InitWasmOptions",
    "WasmBridge",
  ],
  "wasm-contract.ts": [
    "GlueContract",
    "GwenWasmMismatchReason",
    "GwenWasmMismatchError",
    "checkGwenModule",
  ],
  "wasm-instance-provider.ts": [
    "WasmInstanceMode",
    "AutoFallback",
    "WasmInstanceProvider",
    "sharedProvider",
    "isolatedProvider",
    "claimAutoFallback",
    "resetAutoFallbackLog",
    "autoProvider",
    "WeakHandle",
    "weakHandle",
    "SharedBridgePoison",
    "registerSharedBridge",
    "unregisterSharedBridge",
    "poisonInstance",
  ],
  "wasm-module-cache.ts": ["bytesFromDataUrl", "getWasmModule", "invalidateWasmModule"],
  "transform-imports.ts": ["GwenTransformImports", "buildTransformImports"],
};

const ENGINE_FILES = [
  "wasm-bridge.ts",
  "wasm-bridge-types.ts",
  "wasm-contract.ts",
  "wasm-instance-provider.ts",
  "wasm-module-cache.ts",
] as const;

/** `src` paths, without extension, of the six files at their base location. */
const OLD_PATHS = [
  ...ENGINE_FILES.map((file) => `engine/${file.replace(/\.ts$/, "")}`),
  "hooks/wasm/transform-imports",
];

/** sha256 of base `hooks/wasm/shared-memory.ts`. */
const SHARED_MEMORY_BASE_SHA256 =
  "82f4e13297d3e2ddd0f4ea55c57c80065817dcf3fb3c0f92c7c74c5b731a410a";
const SHARED_MEMORY_BASE_IMPORT = 'import type { WasmBridge } from "../../engine/wasm-bridge";';

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
}

function hasExport(node: ts.Statement): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}

/** Every name a file declares with `export`, or re-exports by name; `*` marks an `export *`. */
function exportedNames(file: string): string[] {
  const names: string[] = [];
  for (const node of parse(file).statements) {
    if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      if (clause && ts.isNamedExports(clause))
        names.push(...clause.elements.map((e) => e.name.text));
      else names.push("*");
    } else if (hasExport(node)) {
      if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) names.push(decl.name.text);
        }
      } else if (
        (ts.isFunctionDeclaration(node) ||
          ts.isClassDeclaration(node) ||
          ts.isInterfaceDeclaration(node) ||
          ts.isTypeAliasDeclaration(node) ||
          ts.isEnumDeclaration(node)) &&
        node.name
      ) {
        names.push(node.name.text);
      } else {
        names.push("?");
      }
    }
  }
  return names.sort();
}

/** Every module specifier of `import`, `import type`, `export .. from` and `import("..")`. */
function specifiersOf(file: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      found.push(node.argument.literal.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      found.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(file));
  return found;
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

async function loadIsProductionPath(): Promise<(file: string) => boolean> {
  const url = pathToFileURL(path.join(repoRoot, "scripts/move-proof-paths.mjs")).href;
  const mod: unknown = await import(url);
  const fn = typeof mod === "object" && mod !== null ? Reflect.get(mod, "isProductionPath") : null;
  if (typeof fn !== "function")
    throw new Error("scripts/move-proof-paths.mjs: no isProductionPath");
  return (file) => Reflect.apply(fn, undefined, [file]) === true;
}

describe("bridge folder", () => {
  it("declares every moved name in the bridge folder", () => {
    for (const [file, names] of Object.entries(BRIDGE_FILES)) {
      const full = path.join(srcRoot, "bridge", file);
      expect(existsSync(full), `bridge/${file} exists`).toBe(true);
      expect(exportedNames(full), `bridge/${file}`).toEqual([...names].sort());
    }
  });

  it("keeps the five engine paths as named re-exports of every name", () => {
    for (const file of ENGINE_FILES) {
      const full = path.join(srcRoot, "engine", file);
      const target = `../bridge/${file.replace(/\.ts$/, ".js")}`;
      const statements = parse(full).statements;
      const stray = statements.filter(
        (node) =>
          !(
            ts.isExportDeclaration(node) &&
            node.exportClause !== undefined &&
            ts.isNamedExports(node.exportClause) &&
            node.moduleSpecifier !== undefined &&
            ts.isStringLiteral(node.moduleSpecifier) &&
            node.moduleSpecifier.text === target
          ),
      );
      expect(
        stray.map((node) => node.getText()),
        `engine/${file}: statements other than a named re-export from ${target}`,
      ).toEqual([]);
      expect(exportedNames(full), `engine/${file}`).toEqual([...(BRIDGE_FILES[file] ?? [])].sort());
    }
  });

  it("removes the hooks/wasm transform-imports path and keeps shared-memory", () => {
    expect(existsSync(path.join(srcRoot, "hooks/wasm/transform-imports.ts"))).toBe(false);
    const sharedMemory = readFileSync(path.join(srcRoot, "hooks/wasm/shared-memory.ts"), "utf8");
    expect(sharedMemory).toMatch(
      /^import type \{ WasmBridge \} from "\.\.\/\.\.\/bridge\/wasm-bridge(?:\.js)?";$/m,
    );
    const restored = sharedMemory.replace(
      /^import type \{ WasmBridge \} from "\.\.\/\.\.\/bridge\/wasm-bridge(?:\.js)?";$/m,
      SHARED_MEMORY_BASE_IMPORT,
    );
    expect(createHash("sha256").update(restored).digest("hex")).toBe(SHARED_MEMORY_BASE_SHA256);
  });

  it("imports the bridge folder from production code", async () => {
    const isProductionPath = await loadIsProductionPath();
    const oldTargets = new Set(OLD_PATHS.map((p) => path.join(srcRoot, p)));
    const reExportFiles = new Set(ENGINE_FILES.map((f) => path.join(srcRoot, "engine", f)));
    const violations: string[] = [];
    for (const file of walk(srcRoot)) {
      const rel = path.relative(repoRoot, file);
      if (!isProductionPath(rel) || reExportFiles.has(file)) continue;
      for (const spec of specifiersOf(file)) {
        if (!spec.startsWith(".")) continue;
        const resolved = path.resolve(path.dirname(file), spec).replace(/\.(?:js|ts)$/, "");
        if (oldTargets.has(resolved)) violations.push(`${rel} -> ${spec}`);
      }
    }
    expect(violations.sort()).toEqual([]);
  });
});
