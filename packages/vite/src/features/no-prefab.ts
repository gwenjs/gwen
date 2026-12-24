/**
 * Whether a `defineActor` call is proven to have a prefab. Unproven counts as none: a flag wrongly
 * off breaks the game in production only.
 */
import type { CallExpression, Node, Program } from "oxc-parser";
import { walk } from "../oxc/index.js";
import { unwrapped } from "./scene-options.js";

/** The module ids that export `defineActor` and `definePrefab`. */
export const ACTOR_SOURCES: readonly string[] = [
  "@gwenjs/core/actor",
  "#gwen/actor",
  "#gwen",
  "virtual:gwen/auto-imports",
];

/** "sure": no prefab. "doubt": not proven to have one. "off": it has one. */
export type PrefabRead = "sure" | "doubt" | "off";

/**
 * One binding of a name: the value of a `const`, the engine `definePrefab`, a namespace of an
 * actor module, or anything else.
 */
type Binding = Node | "definePrefab" | "namespace" | "other";

function bindingsOf(program: Program): ReadonlyMap<string, readonly Binding[]> {
  const bindings = new Map<string, Binding[]>();
  const bind = (name: string, binding: Binding): void => {
    const known = bindings.get(name);
    if (known === undefined) bindings.set(name, [binding]);
    else known.push(binding);
  };
  /** Every identifier of a declared pattern, keys and defaults included: that only adds doubts. */
  const other = (pattern: Node | null | undefined): void => {
    if (pattern === null || pattern === undefined) return;
    walk(pattern, {
      enter(node) {
        if (node.type === "Identifier") bind(node.name, "other");
      },
    });
  };
  walk(program, {
    enter(node) {
      switch (node.type) {
        case "ImportDeclaration": {
          const actor = ACTOR_SOURCES.includes(node.source.value);
          for (const spec of node.specifiers) {
            if (actor && spec.type === "ImportNamespaceSpecifier") {
              bind(spec.local.name, "namespace");
              continue;
            }
            const prefab =
              actor &&
              spec.type === "ImportSpecifier" &&
              spec.imported.type === "Identifier" &&
              spec.imported.name === "definePrefab";
            bind(spec.local.name, prefab ? "definePrefab" : "other");
          }
          break;
        }
        case "VariableDeclaration":
          for (const { id, init } of node.declarations) {
            if (node.kind === "const" && id.type === "Identifier" && init !== null) {
              bind(id.name, init);
            } else other(id);
          }
          break;
        case "FunctionDeclaration":
        case "FunctionExpression":
        case "ArrowFunctionExpression":
          other(node.id);
          for (const param of node.params) other(param);
          break;
        case "ClassDeclaration":
        case "ClassExpression":
        case "TSEnumDeclaration":
        case "TSModuleDeclaration":
        case "TSImportEqualsDeclaration":
          other(node.id);
          break;
        case "CatchClause":
          other(node.param);
          break;
        default:
      }
    },
  });
  return bindings;
}

function isFunction(node: Node | undefined): boolean {
  return node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression";
}

/** Reads the `defineActor` calls of one module. */
export function prefabReader(program: Program): (call: CallExpression) => PrefabRead {
  let found: ReadonlyMap<string, readonly Binding[]> | undefined;
  const of = (name: string): readonly Binding[] | undefined =>
    (found ??= bindingsOf(program)).get(name);

  /** A call of the engine `definePrefab`: imported, auto-imported or a namespace member. */
  const isPrefabCall = (node: Node): boolean => {
    const value = unwrapped(node);
    if (value.type !== "CallExpression") return false;
    const callee = value.callee;
    if (callee.type === "Identifier") {
      const bound = of(callee.name);
      if (bound === undefined) return callee.name === "definePrefab";
      return bound.every((binding) => binding === "definePrefab");
    }
    if (callee.type !== "MemberExpression" || callee.computed) return false;
    if (callee.object.type !== "Identifier" || callee.property.type !== "Identifier") return false;
    const bound = of(callee.object.name);
    return (
      callee.property.name === "definePrefab" &&
      bound !== undefined &&
      bound.every((binding) => binding === "namespace")
    );
  };

  /** A `definePrefab` call, or a name whose every binding is a `const` of one. */
  const isPrefab = (node: Node): boolean => {
    if (node.type !== "Identifier") return isPrefabCall(node);
    const bound = of(node.name);
    return (
      bound !== undefined &&
      bound.every((binding) => typeof binding !== "string" && isPrefabCall(binding))
    );
  };

  return (call) => {
    const args = call.arguments.map((argument) => unwrapped(argument));
    const head = args[0];
    const named =
      head?.type === "TemplateLiteral" ||
      (head?.type === "Literal" && typeof head.value === "string");
    const [first, second] = named ? args.slice(1) : args;
    if (isFunction(first)) return "sure";
    if (first === undefined || first.type === "SpreadElement") return "doubt";
    if (first.type === "ObjectExpression" || isPrefab(first)) return "off";
    return named && isFunction(second) ? "off" : "doubt";
  };
}
