import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const indexPath = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "plugin", "index.ts");
const source = ts.createSourceFile(
  "index.ts",
  readFileSync(indexPath, "utf8"),
  ts.ScriptTarget.Latest,
  true,
);

const HOISTED = [
  "P2State",
  "entityIsDead",
  "setOwner",
  "clearOwner",
  "guard",
  "resolveOwner",
  "failExport",
  "noBodyError",
  "notKinematicError",
  "callPhysicsExport",
];
const TAKE_STATE = [
  "entityIsDead",
  "setOwner",
  "clearOwner",
  "guard",
  "resolveOwner",
  "failExport",
  "callPhysicsExport",
];
const TAKE_NONE = ["noBodyError", "notKinematicError"];

/** The function and interface declarations that are statements of the module. */
function moduleDeclarations(): Map<string, ts.Node> {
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

/** The body of the module function `makeAdapter`, or undefined when there is none. */
function makeAdapterBody(): ts.Block | undefined {
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === "makeAdapter") {
      return statement.body;
    }
  }
  return undefined;
}

/** Names of the functions and interfaces declared anywhere under `root`. */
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
  ts.forEachChild(root, visit);
  return names;
}

/** The type text of each parameter of a function declaration. */
function parameterTypes(node: ts.Node | undefined): string[] {
  if (node === undefined || !ts.isFunctionDeclaration(node)) return [];
  return node.parameters.map((parameter) => parameter.type?.getText(source) ?? "");
}

/** The name of each parameter of a function declaration. */
function parameterNames(node: ts.Node | undefined): string[] {
  if (node === undefined || !ts.isFunctionDeclaration(node)) return [];
  return node.parameters.map((parameter) => parameter.name.getText(source));
}

describe("Physics2D plugin hoist", () => {
  it("the state, owner and error helpers are declared at module level of index", () => {
    const atModule = moduleDeclarations();
    const body = makeAdapterBody();
    expect(body).toBeDefined();
    const insideAdapter = body === undefined ? new Set<string>() : declaredUnder(body);

    expect(HOISTED.filter((name) => !atModule.has(name))).toEqual([]);
    expect(HOISTED.filter((name) => insideAdapter.has(name))).toEqual([]);
  });

  it("the helpers take P2State first, no module variable holds one and the store is built inside makeAdapter", () => {
    const atModule = moduleDeclarations();
    for (const name of TAKE_STATE) {
      expect(parameterNames(atModule.get(name))[0], `${name} first parameter`).toBe("st");
      expect(parameterTypes(atModule.get(name))[0], `${name} first parameter type`).toBe("P2State");
    }
    for (const name of TAKE_NONE) {
      expect(parameterTypes(atModule.get(name)), `${name} parameters`).not.toContain("P2State");
      expect(parameterNames(atModule.get(name)), `${name} parameters`).not.toContain("st");
    }

    const mutableModuleVariables = source.statements.filter(
      (statement) =>
        ts.isVariableStatement(statement) &&
        (statement.declarationList.flags & ts.NodeFlags.Const) === 0 &&
        statement.getText(source).includes("P2State"),
    );
    expect(mutableModuleVariables).toEqual([]);

    const body = makeAdapterBody();
    expect(body).toBeDefined();
    const calls: string[] = [];
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        node.expression.getText(source) === "createEngineLocal" &&
        node.typeArguments?.[0]?.getText(source) === "P2State"
      ) {
        calls.push(node.getText(source));
      }
      ts.forEachChild(node, visit);
    };
    if (body !== undefined) ts.forEachChild(body, visit);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("cfg.debug");
  });
});
