/**
 * Where the needs of an actor are written: the `deps` option of its `defineActor` call, after the
 * author's. A bundler then drops them with an unused actor.
 */

import type { Node, ObjectExpression } from "oxc-parser";
import type { TransformEdit } from "../pipeline/types.js";
import { unwrap } from "./unwrap.js";

const HELPER = "__gwenDeps";

/**
 * Appended to a module whose `deps` only the run knows. The author's expression is the argument:
 * it runs once, where it ran. A function is handed on for `defineActor` to refuse. The options
 * are copied, so a getter is read once and the other keys stay. The copy holds no inherited `deps`.
 */
export const DEPS_HELPER = `
function ${HELPER}(options, found) {
  if (typeof options === "function") return options;
  const copy = { ...options };
  const deps = "deps" in copy ? copy.deps : options?.deps;
  return { ...copy, deps: [...new Set([...(deps ?? []), ...found])] };
}
`;

/** The options this unit already wrote: a second pass leaves them. */
export function isJoined(options: Node): boolean {
  if (options.type !== "CallExpression" || options.callee.type !== "Identifier") return false;
  const { name } = options.callee;
  // A bundler renames the second helper of a chunk to `__gwenDeps$1`.
  return name === HELPER || name.startsWith(`${HELPER}$`);
}

function isDepsKey(property: ObjectExpression["properties"][number]): boolean {
  if (property.type !== "Property" || property.computed) return false;
  if (property.key.type === "Identifier") return property.key.name === "deps";
  return property.key.type === "Literal" && property.key.value === "deps";
}

/** The author wrote a `deps` key in the call. */
export function writesDeps(options: Node): boolean {
  const object = unwrap(options);
  return object.type === "ObjectExpression" && object.properties.some(isDepsKey);
}

/**
 * The edits that put `names` in an options literal. `undefined` when only the run knows its
 * `deps`: a spread or a computed key may set it, or it is not an array of names.
 */
function literalEdits(options: Node, names: readonly string[]): TransformEdit[] | undefined {
  const object = unwrap(options);
  if (object.type !== "ObjectExpression") return undefined;
  let deps: ObjectExpression["properties"][number] | undefined;
  let hidden = false;
  for (const property of object.properties) {
    if (property.type === "SpreadElement" || property.computed) hidden = true;
    else if (isDepsKey(property)) {
      deps = property;
      hidden = false;
    }
  }
  if (hidden) return undefined;
  if (deps === undefined) {
    const first = object.properties[0];
    const added = `deps: [${names.join(", ")}]`;
    if (first === undefined) return [{ kind: "insert", at: object.start + 1, text: ` ${added} ` }];
    return [{ kind: "insert", at: first.start, text: `${added}, ` }];
  }
  if (deps.type !== "Property" || deps.kind !== "init") return undefined;
  if (deps.value.type !== "ArrayExpression") return undefined;
  const written = new Set<string>();
  for (const element of deps.value.elements) {
    if (element?.type !== "Identifier") return undefined;
    written.add(element.name);
  }
  const missing = names.filter((name) => !written.has(name)).join(", ");
  if (missing === "") return [];
  const last = deps.value.elements.at(-1);
  if (!last) return [{ kind: "insert", at: deps.value.start + 1, text: missing }];
  return [{ kind: "insert", at: last.end, text: `, ${missing}` }];
}

/**
 * Join `names` to the options of a call whose factory argument ends at `factoryEnd`. `helper` asks
 * for {@link DEPS_HELPER} in the module.
 */
export function optionEdits(
  factoryEnd: number,
  options: Node | undefined,
  names: readonly string[],
): { readonly edits: readonly TransformEdit[]; readonly helper: boolean } {
  const list = names.join(", ");
  if (options === undefined) {
    const text = `, { deps: [${list}] }`;
    return { edits: [{ kind: "insert", at: factoryEnd, text }], helper: false };
  }
  const literal = literalEdits(options, names);
  if (literal !== undefined) return { edits: literal, helper: false };
  const edits: TransformEdit[] = [
    { kind: "insert", at: options.start, text: `/* @__PURE__ */ ${HELPER}(` },
    { kind: "insert", at: options.end, text: `, [${list}])` },
  ];
  return { edits, helper: true };
}

/**
 * The assignment after a declaration, for a dependency the call cannot read yet. With `joined`,
 * the list the options already gave is kept first.
 */
export function depsStatement(actor: string, names: readonly string[], joined: boolean): string {
  const found = names.map((name) => `${name}._plugin`).join(", ");
  const list = joined ? `...new Set([...(${actor}._plugin._deps ?? []), ${found}])` : found;
  return `${actor}._plugin._deps = [${list}];`;
}
