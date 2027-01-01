/**
 * The sites of the `method` rules (`{ method, option }`): a call of a member of that name on any
 * receiver, `x[name](…)` with a name the scan cannot read, and the method taken from its object,
 * by a read or by destructuring. `declared.ts` reads the option of each call.
 */
import type { CallExpression, Node } from "oxc-parser";
import { isMethodRule, type DeclaredRule } from "./names.js";
import type { ModuleFacts } from "./scan.js";
import { calledName, INERT, keyName, WRAPPERS } from "./scene-options.js";

export interface MethodSite {
  readonly node: Node;
  /** The name read. `null`: `x[name](…)`. */
  readonly method: string | null;
  /** The call to read the option in. Absent: the method is taken from its object. */
  readonly call?: CallExpression;
}

/** True for a read that gives the member on: not written, not only tested or computed. */
function isTaken(member: Node, parent: Node | undefined): boolean {
  if (parent === undefined) return true;
  if (parent.type === "ArrayPattern" || INERT.has(parent.type)) return false;
  if (parent.type === "ConditionalExpression") return parent.test !== member;
  return parent.type !== "AssignmentExpression" || parent.left !== member;
}

/** The sites of one module for the `method` rules of `rules`. None of them: nothing is read. */
export function methodSites(facts: ModuleFacts, rules: readonly DeclaredRule[]): MethodSite[] {
  const methods = new Set(rules.filter(isMethodRule).map((rule) => rule.rule.method));
  if (methods.size === 0) return [];
  const sites: MethodSite[] = [];
  for (const node of facts.members) {
    if (node.type !== "MemberExpression") continue;
    const method = calledName(node);
    // `x[0]` names its member, `this.#m` is no public method.
    const unread = method === null && node.computed && node.property.type !== "Literal";
    if (!unread && (method === null || !methods.has(method))) continue;
    // `(x.m)(…)` is a call of `x.m`.
    let value: Node = node;
    let parent = facts.parents.get(value);
    while (parent !== undefined && WRAPPERS.has(parent.type)) {
      value = parent;
      parent = facts.parents.get(value);
    }
    if (parent?.type === "CallExpression" && parent.callee === value) {
      sites.push({ node, method, call: parent });
    } else if (!unread && isTaken(value, parent)) sites.push({ node, method });
  }
  for (const pattern of facts.patterns) {
    if (pattern.type !== "ObjectPattern") continue;
    for (const node of pattern.properties) {
      const method = keyName(node);
      if (method !== null && methods.has(method)) sites.push({ node, method });
    }
  }
  return sites;
}
