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
const bodies = load("body-management.ts");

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

/** The thirteen body methods of `createAPI`, each a module function of body-management taking `st` first. */
const BODY_METHODS: readonly string[] = [
  "addRigidBody",
  "removeBody",
  "hasBody",
  "getBodyKind",
  "setKinematicPosition",
  "setKinematicPositionWithAngle",
  "teleportBody",
  "bulkStepKinematics",
  "applyImpulse",
  "setLinearVelocity",
  "getLinearVelocity",
  "getPosition",
  "setLinearDamping",
];

/** The two types the body methods take, declared at module level of body-management, not exported. */
const BRIDGE_TYPES: readonly string[] = ["LiveBridge", "ReadScratch"];

/** The type alias declarations that are statements of the module. */
function moduleTypeAliases(source: ts.SourceFile): Map<string, ts.TypeAliasDeclaration> {
  const found = new Map<string, ts.TypeAliasDeclaration>();
  for (const statement of source.statements) {
    if (ts.isTypeAliasDeclaration(statement)) found.set(statement.name.text, statement);
  }
  return found;
}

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

/** The object literal that initialises `const api` in createAPI, or undefined. */
function apiLiteral(): ts.ObjectLiteralExpression | undefined {
  let found: ts.ObjectLiteralExpression | undefined;
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(index) === "api" &&
      node.initializer !== undefined &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      found = node.initializer;
    }
    ts.forEachChild(node, visit);
  };
  visit(index);
  return found;
}

/**
 * The one call an `api` arrow makes: its expression body, or the only `return` of its block.
 * Undefined for anything else (a second statement, a member that is not an arrow).
 */
function singleCall(
  member: ts.ObjectLiteralElementLike | undefined,
): ts.CallExpression | undefined {
  if (member === undefined || !ts.isPropertyAssignment(member)) return undefined;
  const arrow = member.initializer;
  if (!ts.isArrowFunction(arrow)) return undefined;
  let body: ts.Node = arrow.body;
  if (ts.isBlock(body)) {
    const only = body.statements.length === 1 ? body.statements[0] : undefined;
    if (only === undefined || !ts.isReturnStatement(only) || only.expression === undefined) {
      return undefined;
    }
    body = only.expression;
  }
  return ts.isCallExpression(body) ? body : undefined;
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
  it("the thirteen body methods and the two bridge types are module level declarations of body-management and none is declared in index", () => {
    const declared = moduleDeclarations(bodies);
    const types = moduleTypeAliases(bodies);
    const missing: string[] = [];
    const notStateFirst: string[] = [];
    for (const name of BODY_METHODS) {
      const declaration = declared.get(name);
      if (declaration === undefined) missing.push(name);
      else if (
        parameterNames(bodies, declaration)[0] !== "st" ||
        parameterTypes(bodies, declaration)[0] !== "P2State"
      ) {
        notStateFirst.push(name);
      }
    }
    for (const name of BRIDGE_TYPES) {
      if (!types.has(name)) missing.push(name);
    }
    expect(missing).toEqual([]);
    expect(notStateFirst).toEqual([]);

    const exportedTypes = BRIDGE_TYPES.filter((name) => {
      const node = types.get(name);
      return (
        node !== undefined && (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) !== 0
      );
    });
    expect(exportedTypes).toEqual([]);

    const stillInIndex = [...BODY_METHODS, ...BRIDGE_TYPES].filter(
      (name) => declaredUnder(index).has(name) || moduleTypeAliases(index).has(name),
    );
    expect(stillInIndex).toEqual([]);
  });

  it("index imports the thirteen body methods from body-management and each api member is one call to the imported name", () => {
    const imported = new Set<string>();
    let importCount = 0;
    for (const statement of index.statements) {
      if (
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === "./body-management"
      ) {
        importCount += 1;
        const bindings = statement.importClause?.namedBindings;
        if (bindings !== undefined && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) imported.add(element.name.text);
        }
      }
    }
    expect(importCount).toBe(1);
    expect(BODY_METHODS.filter((name) => !imported.has(name))).toEqual([]);

    const literal = apiLiteral();
    expect(literal).toBeDefined();
    const members = new Map<string, ts.ObjectLiteralElementLike>();
    for (const member of literal?.properties ?? []) {
      if (member.name !== undefined) members.set(member.name.getText(index), member);
    }

    const notOneCall: string[] = [];
    const wrongFirstArgument: string[] = [];
    const strayArguments: string[] = [];
    for (const name of BODY_METHODS) {
      const call = singleCall(members.get(name));
      if (call === undefined || call.expression.getText(index) !== name) {
        notOneCall.push(name);
        continue;
      }
      if (call.arguments[0]?.getText(index) !== "st") wrongFirstArgument.push(name);
      // The bridge getter reaches the function (live or live()), and no other call hides in the
      // arguments: live() must still run before any other effect.
      const texts = call.arguments.map((argument) => argument.getText(index));
      const nested: string[] = [];
      for (const argument of call.arguments) {
        const visit = (node: ts.Node): void => {
          if (ts.isCallExpression(node) && node.getText(index) !== "live()") {
            nested.push(node.getText(index));
          }
          ts.forEachChild(node, visit);
        };
        visit(argument);
      }
      if (!(texts.includes("live") || texts.includes("live()")) || nested.length > 0) {
        strayArguments.push(name);
      }
    }
    expect(notOneCall).toEqual([]);
    expect(wrongFirstArgument).toEqual([]);
    expect(strayArguments).toEqual([]);

    const moduleLets = index.statements
      .filter(
        (statement) =>
          ts.isVariableStatement(statement) &&
          (statement.declarationList.flags & ts.NodeFlags.Const) === 0,
      )
      .map((statement) => statement.getText(index));
    expect(moduleLets).toEqual([]);
  });
});
