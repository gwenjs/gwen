/**
 * Every real dev server of the suite has a dependency cache folder of its own.
 * A shared folder makes two optimizer commits delete each other's `deps` (ENOTEMPTY / ENOENT).
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { ViteDevServer } from "vite";
import { describe, expect, inject, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer, resolveConfig, withoutPrebundle } from "./isolated-server.js";
import setup from "./vite-cache-root.setup.js";

const testsDir = fileURLToPath(new URL("./", import.meta.url));
const packageRoot = join(testsDir, "..");
const helperFile = join(testsDir, "isolated-server.ts");
const fixtureRoot = join(testsDir, "fixtures", "pipeline-app");

function openServer(cacheDir?: string): Promise<ViteDevServer> {
  return createServer({
    configFile: false,
    root: fixtureRoot,
    logLevel: "silent",
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null },
    ...(cacheDir === undefined ? {} : { cacheDir }),
  });
}

const skippedNames = ["fixtures", "browser", "node_modules"];

/**
 * Runs a filesystem read and returns `fallback` when the path vanished (ENOENT); any other error
 * is rethrown. Sibling tests create and remove folders under tests/ while this walk runs
 * (tmp-kit-fixture-* in kit-transform.test.ts:308, query-hoist-eval-* in query-hoist-eval.test.ts:112,
 * async-context-runtime-* in async-context-runtime.test.ts:142), and a name list of them cannot stay
 * complete: a path that disappears between its listing and its read is not a source.
 */
function readOrElse<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return fallback;
    throw error;
  }
}

/** Every .ts file under `dir`, except fixtures (other packages), browser (own suite) and node_modules. */
function testSources(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readOrElse(() => readdirSync(dir, { withFileTypes: true }), [])) {
    const path = join(dir, entry.name);
    if (entry.isFile() && entry.name.endsWith(".ts")) files.push(path);
    if (entry.isDirectory() && !skippedNames.includes(entry.name)) files.push(...testSources(path));
  }
  return files;
}

/**
 * True when the source opens a server through the `createServer` of "vite": a named or aliased
 * import, a member of a namespace import, or a re-export (`export { createServer } from "vite"`,
 * `export * from "vite"`) that lets another file import it without going through the helper.
 */
function opensViteServer(fileName: string, text: string): boolean {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const namespaces = new Set<string>();
  let found = false;
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      if (statement.moduleSpecifier.text !== "vite") continue;
      const bindings = statement.importClause?.namedBindings;
      if (bindings === undefined) continue;
      if (ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
      if (!ts.isNamedImports(bindings)) continue;
      for (const element of bindings.elements) {
        if ((element.propertyName ?? element.name).text === "createServer") found = true;
      }
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === "vite"
    ) {
      const clause = statement.exportClause;
      const exportsAll = clause === undefined || ts.isNamespaceExport(clause);
      const exportsCreate =
        clause !== undefined &&
        ts.isNamedExports(clause) &&
        clause.elements.some(
          (element) => (element.propertyName ?? element.name).text === "createServer",
        );
      if (exportsAll || exportsCreate) found = true;
    }
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      namespaces.has(node.expression.text) &&
      node.name.text === "createServer"
    ) {
      found = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("isolated vite test servers", () => {
  it("gives each server a cache folder of its own, outside the package, and keeps a cacheDir the caller passes", async () => {
    const root = inject("viteCacheRoot");
    const explicit = join(root, "explicit", ".vite");
    let a: ViteDevServer | undefined;
    let b: ViteDevServer | undefined;
    let c: ViteDevServer | undefined;
    try {
      a = await openServer();
      b = await openServer();
      c = await openServer(explicit);
      expect(a.config.cacheDir).not.toBe(b.config.cacheDir);
      for (const dir of [a.config.cacheDir, b.config.cacheDir]) {
        expect(dir.startsWith(root)).toBe(true);
        expect(dir.endsWith("/.vite")).toBe(true);
      }
      expect(c.config.cacheDir).toBe(explicit);
    } finally {
      await a?.close();
      await b?.close();
      await c?.close();
    }
  });

  it("removes the cache root, with every folder left in it, when the run ends", () => {
    let root = "";
    const teardown = setup({
      provide: (_key, value) => {
        root = value;
      },
    });
    try {
      mkdirSync(join(root, "1-1", ".vite", "deps_temp_x"), { recursive: true });
      writeFileSync(join(root, "1-1", ".vite", "deps_temp_x", "f.js"), "export {};\n");
      expect(existsSync(root)).toBe(true);
    } finally {
      teardown();
    }
    expect(existsSync(root)).toBe(false);
  });

  it("no test file opens a Vite dev server without its own cache folder", () => {
    const offenders = testSources(testsDir)
      .filter(
        (file) =>
          file !== helperFile &&
          opensViteServer(
            file,
            readOrElse(() => readFileSync(file, "utf8"), ""),
          ),
      )
      .map((file) => relative(packageRoot, file).split(sep).join("/"));
    expect(offenders, 'import createServer from "./isolated-server.js", not from "vite"').toEqual(
      [],
    );
  });

  it("the guard flags a named, aliased, namespace and re-exported createServer of vite, and nothing else", () => {
    const flagged = [
      'import { createServer } from "vite";',
      'import { createServer as open } from "vite";',
      'import * as vite from "vite";\nvite.createServer({});',
      'export { createServer } from "vite";',
      'export { createServer as open } from "vite";',
      'export * from "vite";',
    ];
    const clean = [
      'import { createServer } from "node:net";',
      'import { build } from "vite";',
      'import * as vite from "vite";\nvite.build({});',
      'export { build } from "vite";',
    ];
    expect(flagged.filter((text) => !opensViteServer("a.ts", text))).toEqual([]);
    expect(clean.filter((text) => opensViteServer("a.ts", text))).toEqual([]);
  });

  it("the file walk skips a path that vanished and still fails on any other read error", () => {
    const scratch = mkdtempSync(join(inject("viteCacheRoot"), "walk-"));
    const missing = join(scratch, "vanished");
    const regularFile = join(scratch, "file.ts");
    writeFileSync(regularFile, "export {};\n");
    expect(testSources(missing)).toEqual([]);
    expect(readOrElse(() => readFileSync(join(missing, "gone.ts"), "utf8"), "fallback")).toBe(
      "fallback",
    );
    expect(() => testSources(regularFile)).toThrow(expect.objectContaining({ code: "ENOTDIR" }));
  });

  it("withoutPrebundle empties the optimizer include list of every environment", async () => {
    const config = await resolveConfig(
      {
        configFile: false,
        root: fixtureRoot,
        logLevel: "silent",
        plugins: [...gwen(), withoutPrebundle()],
        environments: { extra: { optimizeDeps: { include: ["not-a-gwen-entry"] } } },
      },
      "serve",
    );
    expect(config.optimizeDeps.include).toEqual([]);
    expect(config.environments.client?.optimizeDeps.include).toEqual([]);
    expect(config.environments.extra?.optimizeDeps.include).toEqual([]);
  });

  it("the Playwright app server opens on a cache folder of its own", () => {
    const file = join(testsDir, "browser", "support.ts");
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const calls: ts.ObjectLiteralExpression[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const options = node.arguments[0];
        if (
          node.expression.text === "createServer" &&
          options !== undefined &&
          ts.isObjectLiteralExpression(options)
        ) {
          calls.push(options);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    const mentionsRoot = (node: ts.Node): boolean =>
      (ts.isIdentifier(node) && node.text === "root") ||
      ts.forEachChild(node, mentionsRoot) === true;
    const withCacheDir = calls.filter((options) =>
      options.properties.some(
        (property) =>
          ts.isPropertyAssignment(property) &&
          ts.isIdentifier(property.name) &&
          property.name.text === "cacheDir" &&
          mentionsRoot(property.initializer),
      ),
    );
    expect(
      calls.length,
      "tests/browser/support.ts opens no createServer({...}) call",
    ).toBeGreaterThan(0);
    expect(
      withCacheDir.length,
      "tests/browser/support.ts: pass cacheDir: join(root, 'node_modules', '.vite') (a path built from root) to createServer, so the cache folder is the fixture's own whatever its package.json",
    ).toBe(calls.length);
  });
});
