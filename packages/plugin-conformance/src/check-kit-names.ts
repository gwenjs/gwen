/** The names of a kit that a game shares: each one needs `<gwen.hookNamespace>:`. */
import ts from "typescript";
import { packageName, readHookNamespace } from "./check-hooks.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { readGwenContract } from "./gwen-contract.js";
import { scanHookSources } from "./hook-sources.js";
import { isShadowed } from "./import-sources.js";
import { indexJson, isRecord } from "./json.js";
import type { PackageContext } from "./package-context.js";
import {
  isStringLiteralLike,
  isTestFile,
  lineOf,
  listRuntimeFiles,
  parseSource,
  readSourceText,
} from "./source-files.js";
import type { ConformanceFinding } from "./types.js";

/** One name of the kit. `kind` says what it names; a `plugin` may be the namespace alone. */
interface SharedName {
  readonly kind: string;
  readonly name: string;
  readonly file: string;
  readonly line: number;
}

const ENGINE_SPECIFIER = /^(?:#gwen|@gwenjs)\//;
const DEFINE = /^define[A-Z]/;
/** Their first argument is not a name: `defineAsset` takes a kind, the others take none. */
const NAMELESS: ReadonlySet<string> = new Set([
  "defineAsset",
  "defineCollisions",
  "defineGwenModule",
  "definePhysicsModule",
  "definePrefab",
]);

/** Strip the wrappers that only exist for the type checker: `( )`, `as`, `satisfies`. */
export function unwrap(node: ts.Expression): ts.Expression {
  const wrapper =
    ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node);
  return wrapper ? unwrap(node.expression) : node;
}

function keyOf(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
}

/** The value of the property `key`, when `node` is an object literal that writes it. */
export function propertyOf(
  node: ts.Expression | undefined,
  key: string,
): ts.Expression | undefined {
  const object = node === undefined ? undefined : unwrap(node);
  if (object === undefined || !ts.isObjectLiteralExpression(object)) return undefined;
  return object.properties.filter(ts.isPropertyAssignment).find((each) => keyOf(each.name) === key)
    ?.initializer;
}

/** What a factory written in place returns: the body of an arrow, else each `return` of its own. */
function returnedBy(node: ts.Expression | undefined): readonly ts.Expression[] {
  const factory = node === undefined ? undefined : unwrap(node);
  if (!factory || !(ts.isArrowFunction(factory) || ts.isFunctionExpression(factory))) return [];
  if (!ts.isBlock(factory.body)) return [factory.body];
  const returned: ts.Expression[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isFunctionLike(child)) return;
    if (ts.isReturnStatement(child) && child.expression !== undefined) {
      returned.push(child.expression);
    }
    ts.forEachChild(child, visit);
  };
  ts.forEachChild(factory.body, visit);
  return returned;
}

/** The value of the `const` that `identifier` reads: the nearest scope that declares it. */
function constantOf(identifier: ts.Identifier): ts.Expression | undefined {
  let scope: ts.Node | undefined = identifier.parent;
  while (scope !== undefined) {
    if (ts.isBlock(scope) || ts.isSourceFile(scope)) {
      for (const statement of scope.statements.filter(ts.isVariableStatement)) {
        const { flags, declarations } = statement.declarationList;
        const found = declarations.find(
          ({ name }) => ts.isIdentifier(name) && name.text === identifier.text,
        );
        if (found) return flags & ts.NodeFlags.Const ? found.initializer : undefined;
      }
    } else if (
      ts.isFunctionLike(scope) &&
      scope.parameters.some(({ name }) => ts.isIdentifier(name) && name.text === identifier.text)
    ) {
      return undefined;
    }
    scope = scope.parent;
  }
  return undefined;
}

/** What `node` may be: both sides of a condition, and the value of a `const`, `seen` once. */
function valuesOf(node: ts.Expression, seen = new Set<ts.Node>()): readonly ts.Expression[] {
  const value = unwrap(node);
  if (ts.isConditionalExpression(value)) {
    return [...valuesOf(value.whenTrue, seen), ...valuesOf(value.whenFalse, seen)];
  }
  if (!ts.isIdentifier(value)) return [value];
  const constant = constantOf(value);
  if (constant === undefined || seen.has(constant)) return [];
  seen.add(constant);
  return valuesOf(constant, seen);
}

/** The local names that a file imports from the engine: functions, and namespaces. */
export function engineImports(source: ts.SourceFile) {
  const functions = new Map<string, string>();
  const namespaces = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const from = statement.moduleSpecifier;
    if (!ts.isStringLiteral(from) || !ENGINE_SPECIFIER.test(from.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined) continue;
    if (ts.isNamespaceImport(bindings)) {
      namespaces.add(bindings.name.text);
      continue;
    }
    for (const element of bindings.elements) {
      functions.set(element.name.text, (element.propertyName ?? element.name).text);
    }
  }
  return { functions, namespaces };
}

/** The `define*` of the engine that `callee` calls, under an alias or a namespace too. */
export function defineOf(callee: ts.Expression, imports: ReturnType<typeof engineImports>) {
  const local = ts.isPropertyAccessExpression(callee) ? callee.expression : callee;
  if (!ts.isIdentifier(local) || isShadowed(local)) return undefined;
  let name = imports.functions.get(local.text);
  if (ts.isPropertyAccessExpression(callee)) {
    name = imports.namespaces.has(local.text) ? callee.name.text : undefined;
  }
  return name !== undefined && DEFINE.test(name) ? name : undefined;
}

/** The function that `node` names `setup`: a method, a function, a property or a variable. */
function setupOf(node: ts.Node): ts.Node | undefined {
  if (ts.isFunctionDeclaration(node)) return node.name?.text === "setup" ? node : undefined;
  if (ts.isMethodDeclaration(node)) return keyOf(node.name) === "setup" ? node : undefined;
  if (!ts.isPropertyAssignment(node) && !ts.isVariableDeclaration(node)) return undefined;
  if (ts.isObjectBindingPattern(node.name) || ts.isArrayBindingPattern(node.name)) return undefined;
  if (keyOf(node.name) !== "setup" || node.initializer === undefined) return undefined;
  return unwrap(node.initializer);
}

/** The first parameter of `node`, when it is a function named `setup`. */
function setupParameter(node: ts.Node): string | undefined {
  const written = setupOf(node);
  const first = written && ts.isFunctionLike(written) ? written.parameters[0]?.name : undefined;
  return first !== undefined && ts.isIdentifier(first) ? first.text : undefined;
}

/** `engine`, or the first parameter of a `setup` around the call. */
function isEngine(receiver: ts.Expression): boolean {
  if (!ts.isIdentifier(receiver)) return false;
  if (receiver.text === "engine") return true;
  for (let node: ts.Node | undefined = receiver; node !== undefined; node = node.parent) {
    if (setupParameter(node) === receiver.text) return true;
  }
  return false;
}

/** The names that one file of `src` gives, each one a string literal. */
function namesIn(source: ts.SourceFile): readonly SharedName[] {
  const imports = engineImports(source);
  const names: SharedName[] = [];
  // Two factories may return one `const`: its name is one finding.
  const seen = new Set<ts.Node>();
  const add = (kind: string, node: ts.Expression | undefined): void => {
    const literal = node === undefined ? undefined : unwrap(node);
    if (literal === undefined || !isStringLiteralLike(literal) || seen.has(literal)) return;
    seen.add(literal);
    const line = lineOf(source, literal);
    names.push({ kind, name: literal.text, file: source.fileName, line });
  };
  const addDefine = (define: string, args: ts.NodeArray<ts.Expression>): void => {
    if (NAMELESS.has(define)) return;
    const kind = define.charAt(6).toLowerCase() + define.slice(7);
    // Their name is the `name` that their factory returns.
    if (define === "definePlugin" || define === "defineRendererService") {
      for (const returned of returnedBy(args.at(-1)).flatMap((each) => valuesOf(each))) {
        add(kind, propertyOf(returned, "name"));
      }
      return;
    }
    add(kind, args[0]);
    add(kind, propertyOf(args[0], "name"));
  };
  const addMethod = (call: ts.CallExpression): void => {
    const callee = call.expression;
    if (!ts.isPropertyAccessExpression(callee)) return;
    const [first] = call.arguments;
    if (callee.name.text === "provide" && isEngine(callee.expression)) add("service", first);
    if (callee.name.text !== "addPlugin") return;
    add("plugin", propertyOf(first, "name"));
    const provides = propertyOf(first, "provides");
    const list = provides === undefined ? undefined : unwrap(provides);
    if (list === undefined || !ts.isArrayLiteralExpression(list)) return;
    for (const entry of list.elements) add("service", entry);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const define = defineOf(node.expression, imports);
      if (define === undefined) addMethod(node);
      else addDefine(define, node.arguments);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

/** The names of every script file of `src` that is not a test file. */
async function namesInSources(root: string): Promise<readonly SharedName[]> {
  const names: SharedName[] = [];
  for (const file of await listRuntimeFiles(root)) {
    if (isTestFile(file.relative)) continue;
    const text = await readSourceText(file);
    if (text !== undefined) names.push(...namesIn(parseSource(file, text)));
  }
  return names;
}

/** The services of `gwen.provides`, each valid entry once, on its line. */
function providedNames({ manifest, text }: PackageContext): readonly SharedName[] {
  const gwen = isRecord(manifest) ? manifest.gwen : undefined;
  const written: readonly unknown[] =
    isRecord(gwen) && Array.isArray(gwen.provides) ? gwen.provides : [];
  const index = indexJson(text);
  return readGwenContract(manifest, text).provides.map((name) => {
    const path = ["gwen", "provides", String(written.indexOf(name))];
    return { kind: "service", name, file: "package.json", line: index.valueLine(path) ?? 1 };
  });
}

function accepted({ kind, name }: SharedName, namespace: string): boolean {
  if (kind === "plugin" && name === namespace) return true;
  return name.startsWith(`${namespace}:`) && name.length > namespace.length + 1;
}

/** The name to write: the namespace, then what `name` holds after its own prefix. */
function suggested(name: string, namespace: string): string {
  const rest = name === namespace ? "" : name.slice(name.indexOf(":") + 1);
  return `${namespace}:${rest === "" ? "<name>" : rest}`;
}

function finding(message: string, hint: string, file: string, line: number): ConformanceFinding {
  return { code: ConformanceErrorCodes.KIT_NAME, message, hint, file, line };
}

/**
 * One finding per name without the prefix of `gwen.hookNamespace`: the string literals given to
 * the `define*` of the engine, to `engine.provide` and to `addPlugin`, and `gwen.provides`.
 * An invalid namespace, or a missing one beside a hook, is a finding of `hooks`: none here.
 * A missing one with no hook is one finding, when the kit has a name.
 */
export async function checkKitNames(
  context: PackageContext,
): Promise<readonly ConformanceFinding[]> {
  const pkg = packageName(context.manifest);
  const namespace = readHookNamespace(context.manifest, pkg);
  if (namespace.kind === "invalid") return [];
  const names = [...(await namesInSources(context.root)), ...providedNames(context)];
  if (namespace.kind === "valid") {
    const prefix = `${namespace.value}:`;
    return names
      .filter((each) => !accepted(each, namespace.value))
      .map(({ kind, name, file, line }) =>
        finding(
          `${kind} "${name}" in ${file}:${line} has no prefix "${prefix}"`,
          `Name it "${suggested(name, namespace.value)}".`,
          file,
          line,
        ),
      );
  }
  if (names.length === 0) return [];
  const hooks = await scanHookSources(context.root);
  if (hooks.declarations.length + hooks.emits.length > 0) return [];
  return [
    finding(
      `gwen.hookNamespace of ${pkg} is missing, so the names of the kit have no prefix`,
      'Set gwen.hookNamespace in package.json, for example "myplug".',
      "package.json",
      1,
    ),
  ];
}
