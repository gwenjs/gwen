/**
 * Vite 8.0.5 resolves `localhost` twice per config when `server.host` is unset.
 * One slow lookup stalls a test for 5 s. These tests pin the helpers that must
 * pass a host, and the import walk that keeps every other call on those helpers.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { promises as dns } from "node:dns";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import * as isolated from "./isolated-server.js";
import { openPipeline } from "./transform-pipeline/helpers.js";

const testsDir = fileURLToPath(new URL("./", import.meta.url));
const packageRoot = join(testsDir, "..");
const helperFile = join(testsDir, "isolated-server.ts");
const skippedNames = ["fixtures", "browser", "node_modules"];
const entryNames = ["build", "resolveConfig", "createServer"];
const counting = new AsyncLocalStorage<true>();

function readOrElse<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return fallback;
    throw error;
  }
}

/** Every .ts file under `dir`, except fixtures, browser and node_modules. */
function testSources(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readOrElse(() => readdirSync(dir, { withFileTypes: true }), [])) {
    const path = join(dir, entry.name);
    if (entry.isFile() && entry.name.endsWith(".ts")) files.push(path);
    if (entry.isDirectory() && !skippedNames.includes(entry.name)) files.push(...testSources(path));
  }
  return files;
}

function isEntryName(name: string): boolean {
  return entryNames.includes(name);
}

/**
 * True when the source imports `build`, `resolveConfig` or `createServer` from "vite":
 * a named or aliased import, a member of a namespace import, or a re-export.
 * Type-only imports are not calls, so they stay clean.
 */
function importsViteServerApi(fileName: string, text: string): boolean {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const namespaces = new Set<string>();
  let found = false;
  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      statement.importClause?.isTypeOnly !== true &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === "vite"
    ) {
      const bindings = statement.importClause?.namedBindings;
      if (bindings !== undefined && ts.isNamespaceImport(bindings))
        namespaces.add(bindings.name.text);
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if (element.isTypeOnly) continue;
          if (isEntryName((element.propertyName ?? element.name).text)) found = true;
        }
      }
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.isTypeOnly !== true &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === "vite"
    ) {
      const clause = statement.exportClause;
      const exportsAll = clause === undefined || ts.isNamespaceExport(clause);
      const exportsEntry =
        clause !== undefined &&
        ts.isNamedExports(clause) &&
        clause.elements.some(
          (element) =>
            element.isTypeOnly !== true && isEntryName((element.propertyName ?? element.name).text),
        );
      if (exportsAll || exportsEntry) found = true;
    }
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      namespaces.has(node.expression.text) &&
      isEntryName(node.name.text)
    ) {
      found = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function bareServer(): { server: { middlewareMode: true; hmr: false } } {
  return { server: { middlewareMode: true, hmr: false } };
}

function readServerHost(value: unknown): string {
  if (typeof value !== "object" || value === null || !("server" in value)) return "";
  const server = value.server;
  if (typeof server !== "object" || server === null || !("host" in server)) return "";
  const host = server.host;
  return typeof host === "string" ? host : "";
}

async function countLocalhostLookups(run: () => Promise<void>): Promise<number> {
  const original = dns.lookup;
  let count = 0;
  Reflect.set(dns, "lookup", (hostname: string, options?: object) => {
    if (hostname === "localhost" && counting.getStore() === true) count += 1;
    if (options === undefined) return Reflect.apply(original, dns, [hostname]);
    return Reflect.apply(original, dns, [hostname, options]);
  });
  try {
    await counting.run(true, run);
    return count;
  } finally {
    Reflect.set(dns, "lookup", original);
  }
}

describe("vite tests do not resolve localhost", () => {
  it("createServer of the isolated helper looks up localhost 0 times", async () => {
    let server: Awaited<ReturnType<typeof isolated.createServer>> | undefined;
    let lookups = 0;
    try {
      lookups = await countLocalhostLookups(async () => {
        server = await isolated.createServer({
          configFile: false,
          logLevel: "silent",
          ...bareServer(),
        });
      });
    } finally {
      await server?.close();
    }
    expect(lookups).toBe(0);
  });

  it("openPipeline resolves its serve config with 0 localhost lookups", async () => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), "vite-no-lookup-"));
    let lookups = 0;
    try {
      lookups = await countLocalhostLookups(async () => {
        await openPipeline({ root });
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    expect(lookups).toBe(0);
  });

  it("the isolated helper resolveConfig and build look up localhost 0 times", async () => {
    const resolveConfig = Reflect.get(isolated, "resolveConfig");
    const build = Reflect.get(isolated, "build");
    const root = mkdtempSync(join(realpathSync(tmpdir()), "vite-no-lookup-"));
    writeFileSync(join(root, "index.html"), '<script type="module" src="/main.js"></script>\n');
    writeFileSync(join(root, "main.js"), "export {}\n");
    let lookups = -1;
    try {
      if (typeof resolveConfig === "function" && typeof build === "function") {
        const config = {
          configFile: false,
          logLevel: "silent",
          root,
          build: { write: false },
          ...bareServer(),
        };
        lookups = await countLocalhostLookups(async () => {
          await Reflect.apply(resolveConfig, undefined, [config, "serve"]);
          await Reflect.apply(resolveConfig, undefined, [config, "build"]);
          await Reflect.apply(build, undefined, [config]);
        });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    expect(lookups).toBe(0);
  });

  it("the isolated helper keeps a host the caller sets", async () => {
    const resolveConfig = Reflect.get(isolated, "resolveConfig");
    let host = "";
    if (typeof resolveConfig === "function") {
      const resolved: unknown = await Reflect.apply(resolveConfig, undefined, [
        {
          configFile: false,
          logLevel: "silent",
          server: { host: "0.0.0.0", middlewareMode: true, hmr: false },
        },
        "serve",
      ]);
      host = readServerHost(resolved);
    }
    expect(host).toBe("0.0.0.0");
  });

  it("no test file imports build, resolveConfig or createServer from vite directly", () => {
    const flagged = [
      'import { build } from "vite";',
      'import { resolveConfig as load } from "vite";',
      'import { createServer as open } from "vite";',
      'import * as vite from "vite";\nvite.createServer({});',
      'import * as vite from "vite";\nvite.resolveConfig({}, "serve");',
      'import * as vite from "vite";\nvite.build({});',
      'export { build } from "vite";',
      'export { resolveConfig as load } from "vite";',
      'export * from "vite";',
    ];
    const clean = [
      'import type { Plugin } from "vite";',
      'import { type Plugin } from "vite";',
      'import { createLogger } from "vite";',
      'import { build } from "node:net";',
      'import * as vite from "vite";\nvite.createLogger();',
    ];
    expect(flagged.filter((text) => !importsViteServerApi("a.ts", text))).toEqual([]);
    expect(clean.filter((text) => importsViteServerApi("a.ts", text))).toEqual([]);
    const offenders = testSources(testsDir)
      .filter(
        (file) =>
          file !== helperFile &&
          importsViteServerApi(
            file,
            readOrElse(() => readFileSync(file, "utf8"), ""),
          ),
      )
      .map((file) => relative(packageRoot, file).split(sep).join("/"));
    expect(
      offenders,
      'import build, resolveConfig and createServer from "./isolated-server.js", not from "vite"',
    ).toEqual([]);
  });
});
