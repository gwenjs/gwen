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
const colliders = load("collider-management.ts");
const queries = load("spatial-queries.ts");
const events = load("collision-events.ts");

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

/** The eight collider and query functions of `makeAdapter`: four in collider-management, four in spatial-queries, each taking `st` first. */
const COLLIDER_QUERY_FUNCTIONS: readonly string[] = [
  "colliderHandle",
  "warnSuspectCollider",
  "addBoxCollider",
  "addBallCollider",
  "queryRadius",
  "queryRect",
  "pointQuery",
  "findPath",
];
/** The six of them that an `api` member calls. */
const COLLIDER_QUERY_MEMBERS: readonly string[] = COLLIDER_QUERY_FUNCTIONS.slice(2);

/** The two bridge types of body-management: module level, not exported. */
const BRIDGE_TYPES: readonly string[] = ["LiveBridge", "ReadScratch"];
const moduleTypeAliases = (file: ts.SourceFile) =>
  new Map(file.statements.filter(ts.isTypeAliasDeclaration).map((n) => [n.name.text, n] as const));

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

/** The names a module exports, sorted: functions, constants and type aliases. */
function exportedNames(source: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const statement of source.statements) {
    const exported =
      ts.canHaveModifiers(statement) &&
      ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true;
    if (!exported) continue;
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        names.push(declaration.name.getText(source));
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      names.push(statement.name.text);
    }
  }
  return names.sort();
}

/** The names of the module level `const` declarations, exported or not. */
function moduleConstants(source: ts.SourceFile): string[] {
  return source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .map((declaration) => declaration.name.getText(source));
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
    const stateFirst = (name: string): boolean =>
      parameterNames(bodies, declared.get(name))[0] === "st" &&
      parameterTypes(bodies, declared.get(name))[0] === "P2State";
    expect(BODY_METHODS.filter((name) => !stateFirst(name))).toEqual([]);
    expect(BRIDGE_TYPES.filter((name) => !types.has(name))).toEqual([]);
    expect(
      BRIDGE_TYPES.filter((name) => types.get(name)?.getText(bodies).startsWith("export")),
    ).toEqual([]);
    const names = [...BODY_METHODS, ...BRIDGE_TYPES];
    expect(
      names.filter((name) => declaredUnder(index).has(name) || moduleTypeAliases(index).has(name)),
    ).toEqual([]);
  });

  it("index imports the thirteen body methods from body-management and each api member is one call to the imported name", () => {
    const imports = index.statements.filter(
      (node): node is ts.ImportDeclaration =>
        ts.isImportDeclaration(node) &&
        node.moduleSpecifier.getText(index) === '"./body-management"',
    );
    const imported = imports.flatMap((node) => {
      const bindings = node.importClause?.namedBindings;
      return bindings !== undefined && ts.isNamedImports(bindings)
        ? bindings.elements.map((element) => element.name.text)
        : [];
    });
    expect(imports).toHaveLength(1);
    expect(BODY_METHODS.filter((name) => !imported.includes(name))).toEqual([]);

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

  it("the four collider functions are module level declarations of collider-management with only addBoxCollider, addBallCollider, show, suspectColliderWarned and warnSuspectCollider exported and none is declared in index", () => {
    const declared = moduleDeclarations(colliders);
    const colliderFunctions = COLLIDER_QUERY_FUNCTIONS.slice(0, 4);
    const stateFirst = (name: string): boolean =>
      parameterNames(colliders, declared.get(name))[0] === "st" &&
      parameterTypes(colliders, declared.get(name))[0] === "P2State";
    expect(colliderFunctions.filter((name) => !stateFirst(name))).toEqual([]);
    expect(exportedNames(colliders)).toEqual([
      "addBallCollider",
      "addBoxCollider",
      "show",
      "suspectColliderWarned",
      "warnSuspectCollider",
    ]);
    const constants = moduleConstants(colliders);
    expect(constants).toContain("SUSPECT_COLLIDER_MIN_METRES");
    expect(constants).toContain("SUSPECT_COLLIDER_MAX_METRES");
    expect(colliderFunctions.filter((name) => declaredUnder(index).has(name))).toEqual([]);
  });

  it("the four query functions are exported module level declarations of spatial-queries and none is declared in index", () => {
    const declared = moduleDeclarations(queries);
    const queryFunctions = COLLIDER_QUERY_FUNCTIONS.slice(4);
    const stateFirst = (name: string): boolean =>
      parameterNames(queries, declared.get(name))[0] === "st" &&
      parameterTypes(queries, declared.get(name))[0] === "P2State";
    expect(queryFunctions.filter((name) => !stateFirst(name))).toEqual([]);
    expect(queryFunctions.filter((name) => !exportedNames(queries).includes(name))).toEqual([]);
    expect(queryFunctions.filter((name) => declaredUnder(index).has(name))).toEqual([]);
  });

  it("index imports the six api functions, show and suspectColliderWarned from the two new files and they import nothing from index", () => {
    const fromFile = (specifier: string): string[] =>
      index.statements
        .filter(
          (node): node is ts.ImportDeclaration =>
            ts.isImportDeclaration(node) && node.moduleSpecifier.getText(index) === specifier,
        )
        .map((node) => {
          const bindings = node.importClause?.namedBindings;
          return bindings !== undefined && ts.isNamedImports(bindings)
            ? bindings.elements.map((element) => element.name.text).join(",")
            : "";
        });
    // One import line per name, in no particular order.
    expect(fromFile('"./collider-management"').sort()).toEqual([
      "addBallCollider",
      "addBoxCollider",
      "show",
      "suspectColliderWarned",
    ]);
    expect(fromFile('"./spatial-queries"').sort()).toEqual([
      "findPath",
      "pointQuery",
      "queryRadius",
      "queryRect",
    ]);

    const importsIndex = (source: ts.SourceFile): string[] =>
      source.statements
        .filter(ts.isImportDeclaration)
        .map((node) => node.moduleSpecifier.getText(source).slice(1, -1))
        .filter((specifier) =>
          /^(\.|\.\/|\.\/index(\.[jt]s)?|\.\.\/plugin(\/index(\.[jt]s)?)?)$/.test(specifier),
        );
    expect(colliders.statements.length).toBeGreaterThan(0);
    expect(queries.statements.length).toBeGreaterThan(0);
    expect(importsIndex(colliders)).toEqual([]);
    expect(importsIndex(queries)).toEqual([]);
  });

  it("each collider and query api member is one call to its hoisted function with st first and only identifier or property access arguments", () => {
    const literal = apiLiteral();
    expect(literal).toBeDefined();
    const members = new Map<string, ts.ObjectLiteralElementLike>();
    for (const member of literal?.properties ?? []) {
      if (member.name !== undefined) members.set(member.name.getText(index), member);
    }
    /** An identifier, or a property access chain of identifiers (`cfg.pixelsPerMeter`). */
    const plain = (node: ts.Expression): boolean =>
      ts.isIdentifier(node) ||
      (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name) && plain(node.expression));

    const notOneCall: string[] = [];
    const wrongFirstArgument: string[] = [];
    const missingLive: string[] = [];
    const notPlain: string[] = [];
    const defaultedParameter: string[] = [];
    for (const name of COLLIDER_QUERY_MEMBERS) {
      const member = members.get(name);
      const call = singleCall(member);
      if (call === undefined || call.expression.getText(index) !== name) {
        notOneCall.push(name);
        continue;
      }
      if (call.arguments[0]?.getText(index) !== "st") wrongFirstArgument.push(name);
      if (!call.arguments.some((argument) => argument.getText(index) === "live")) {
        missingLive.push(name);
      }
      if (!call.arguments.every(plain)) notPlain.push(name);
      const arrow =
        member !== undefined && ts.isPropertyAssignment(member) ? member.initializer : undefined;
      if (
        arrow !== undefined &&
        ts.isArrowFunction(arrow) &&
        arrow.parameters.some((parameter) => parameter.initializer !== undefined)
      ) {
        defaultedParameter.push(name);
      }
    }
    expect(notOneCall).toEqual([]);
    expect(wrongFirstArgument).toEqual([]);
    expect(missingLive).toEqual([]);
    expect(notPlain).toEqual([]);
    expect(defaultedParameter).toEqual([]);

    const findPath = singleCall(members.get("findPath"));
    expect(findPath?.arguments.map((argument) => argument.getText(index))).toContain("coreSlot");
  });

  it("the four collision event functions and the two event constants are module level declarations of collision-events, exactly EVENT_STRIDE, readCollisionEvents and resolveContacts are exported, none is declared in index", () => {
    const declared = moduleDeclarations(events);
    const functions = [
      "resolveContacts",
      "emptyCollisionBatch",
      "liveSurface",
      "readCollisionEvents",
    ];
    const constants = ["EVENT_STRIDE", "MAX_EVENTS"];
    expect(functions.filter((name) => !declared.has(name))).toEqual([]);
    expect(constants.filter((name) => !moduleConstants(events).includes(name))).toEqual([]);
    expect(exportedNames(events)).toEqual([
      "EVENT_STRIDE",
      "readCollisionEvents",
      "resolveContacts",
    ]);

    expect(parameterNames(events, declared.get("resolveContacts"))).toEqual(["st", "events"]);
    expect(parameterNames(events, declared.get("readCollisionEvents"))).toEqual([
      "st",
      "physicsCoreByEngine",
      "max",
    ]);
    expect(parameterNames(events, declared.get("liveSurface"))).toEqual([
      "st",
      "physicsCoreByEngine",
    ]);
    expect(parameterNames(events, declared.get("emptyCollisionBatch"))).toEqual([]);
    expect(parameterTypes(events, declared.get("resolveContacts"))[0]).toBe("P2State");
    expect(parameterTypes(events, declared.get("readCollisionEvents"))[0]).toBe("P2State");

    expect(functions.filter((name) => declaredUnder(index).has(name))).toEqual([]);
    expect(constants.filter((name) => moduleConstants(index).includes(name))).toEqual([]);
  });

  it("index imports exactly EVENT_STRIDE, readCollisionEvents and resolveContacts from collision-events, one line each, with plain call sites, and collision-events imports nothing from index", () => {
    const lines = index.statements
      .filter(
        (node): node is ts.ImportDeclaration =>
          ts.isImportDeclaration(node) &&
          node.moduleSpecifier.getText(index) === '"./collision-events"',
      )
      .map((node) => {
        const bindings = node.importClause?.namedBindings;
        return bindings !== undefined && ts.isNamedImports(bindings)
          ? bindings.elements.map((element) => element.getText(index)).join(",")
          : "";
      });
    expect(lines.sort()).toEqual(["EVENT_STRIDE", "readCollisionEvents", "resolveContacts"]);

    // The packed reader of physics-core is imported by collision-events only.
    expect(index.getText(index)).not.toContain("readPackedCollisionEvents");
    expect(events.getText(events)).toContain("readPackedCollisionEvents");

    const importsIndex = events.statements
      .filter(ts.isImportDeclaration)
      .map((node) => node.moduleSpecifier.getText(events).slice(1, -1))
      .filter((specifier) =>
        /^(\.|\.\/|\.\/index(\.[jt]s)?|\.\.\/plugin(\/index(\.[jt]s)?)?)$/.test(specifier),
      );
    expect(events.statements.length).toBeGreaterThan(0);
    expect(importsIndex).toEqual([]);

    /** An identifier, or a property access chain of identifiers (`opts?.max`, `batch.events`). */
    const plain = (node: ts.Expression): boolean =>
      ts.isIdentifier(node) ||
      (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name) && plain(node.expression));
    const calls = new Map<string, ts.CallExpression[]>();
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const name = node.expression.text;
        if (name === "resolveContacts" || name === "readCollisionEvents") {
          calls.set(name, [...(calls.get(name) ?? []), node]);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(index);
    const texts = (name: string): string[] =>
      (calls.get(name) ?? []).map((call) => call.getText(index));
    expect(texts("readCollisionEvents").sort()).toEqual([
      "readCollisionEvents(st, physicsCoreByEngine)",
      "readCollisionEvents(st, physicsCoreByEngine, opts?.max)",
      "readCollisionEvents(st, physicsCoreByEngine, opts?.max)",
    ]);
    expect(texts("resolveContacts")).toEqual(["resolveContacts(st, batch.events)"]);
    const notPlain = [
      ...(calls.get("readCollisionEvents") ?? []),
      ...(calls.get("resolveContacts") ?? []),
    ]
      .filter((call) => !call.arguments.every(plain))
      .map((call) => call.getText(index));
    expect(notPlain).toEqual([]);
  });
});
