import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "plugin");

/** The source of a plugin file, empty when the file does not exist yet. */
function load(file: string): ts.SourceFile {
  const path = join(pluginDir, file);
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

const index = load("index.ts");
const context = load("plugin-context.ts");
const owner = load("entity-owner.ts");
const errors = load("wasm-errors.ts");

/** Each name with the file that declares it at module level. */
const HOISTED: ReadonlyArray<readonly [string, ts.SourceFile]> = [
  ["P2State", context],
  ["entityIsDead", owner],
  ["setOwner", owner],
  ["clearOwner", owner],
  ["guard", owner],
  ["resolveOwner", owner],
  ["failExport", errors],
  ["noBodyError", errors],
  ["notKinematicError", errors],
  ["callPhysicsExport", errors],
];
const TAKE_STATE: ReadonlyArray<readonly [string, ts.SourceFile]> = HOISTED.filter(
  ([name]) => name !== "P2State" && name !== "noBodyError" && name !== "notKinematicError",
);
const TAKE_NONE: ReadonlyArray<readonly [string, ts.SourceFile]> = HOISTED.filter(
  ([name]) => name === "noBodyError" || name === "notKinematicError",
);

/** The function and interface declarations that are statements of the module. */
function moduleDeclarations(source: ts.SourceFile): Map<string, ts.Node> {
  const found = new Map<string, ts.Node>();
  for (const statement of source.statements) {
    if (
      (ts.isFunctionDeclaration(statement) || ts.isInterfaceDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      found.set(statement.name.text, statement);
    }
  }
  return found;
}

/** The body of the module function `makeAdapter` of index, or undefined when there is none. */
function makeAdapterBody(): ts.Block | undefined {
  for (const statement of index.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === "makeAdapter") {
      return statement.body;
    }
  }
  return undefined;
}

/** Names of the functions and interfaces declared anywhere under `root`, at any depth. */
function declaredUnder(root: ts.Node): Set<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      (ts.isFunctionDeclaration(node) || ts.isInterfaceDeclaration(node)) &&
      node.name !== undefined
    ) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return names;
}

/** The type text of each parameter of a function declaration. */
function parameterTypes(source: ts.SourceFile, node: ts.Node | undefined): string[] {
  if (node === undefined || !ts.isFunctionDeclaration(node)) return [];
  return node.parameters.map((parameter) => parameter.type?.getText(source) ?? "");
}

/** The name of each parameter of a function declaration. */
function parameterNames(source: ts.SourceFile, node: ts.Node | undefined): string[] {
  if (node === undefined || !ts.isFunctionDeclaration(node)) return [];
  return node.parameters.map((parameter) => parameter.name.getText(source));
}

describe("Physics2D plugin hoist", () => {
  it("the state, owner and error helpers are declared at module level of their own files and nowhere in index", () => {
    const missingFromOwnFile = HOISTED.filter(
      ([name, file]) => !moduleDeclarations(file).has(name),
    ).map(([name]) => name);
    const stillInIndex = HOISTED.filter(([name]) => declaredUnder(index).has(name)).map(
      ([name]) => name,
    );

    expect(missingFromOwnFile).toEqual([]);
    expect(stillInIndex).toEqual([]);
  });

  it("the helpers take P2State first, no module variable holds one and the store is built inside makeAdapter of index", () => {
    for (const [name, file] of TAKE_STATE) {
      const declaration = moduleDeclarations(file).get(name);
      expect(parameterNames(file, declaration)[0], `${name} first parameter`).toBe("st");
      expect(parameterTypes(file, declaration)[0], `${name} first parameter type`).toBe("P2State");
    }
    for (const [name, file] of TAKE_NONE) {
      const declaration = moduleDeclarations(file).get(name);
      expect(declaration, `${name} is declared`).toBeDefined();
      expect(parameterTypes(file, declaration), `${name} parameters`).not.toContain("P2State");
      expect(parameterNames(file, declaration), `${name} parameters`).not.toContain("st");
    }

    const mutableModuleVariables = [index, context, owner, errors].flatMap((file) =>
      file.statements
        .filter(
          (statement) =>
            ts.isVariableStatement(statement) &&
            (statement.declarationList.flags & ts.NodeFlags.Const) === 0 &&
            statement.getText(file).includes("P2State"),
        )
        .map((statement) => `${file.fileName}: ${statement.getText(file)}`),
    );
    expect(mutableModuleVariables).toEqual([]);

    const body = makeAdapterBody();
    expect(body).toBeDefined();
    const calls: string[] = [];
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        node.expression.getText(index) === "createEngineLocal" &&
        node.typeArguments?.[0]?.getText(index) === "P2State"
      ) {
        calls.push(node.getText(index));
      }
      ts.forEachChild(node, visit);
    };
    if (body !== undefined) ts.forEachChild(body, visit);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("cfg.debug");
  });
});
