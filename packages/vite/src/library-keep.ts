/**
 * `gwen:library-keep`, first unit of `gwenLibrary()`: its `)` comes before what a later unit
 * appends at the end of the module. A default export and a wrapped call get no
 * `deps`, some no name. Bundled, they are a plain declaration that a second pass would name, give
 * `deps` or refuse. Behind an identity function, no unit reads them.
 */

import type { CallExpression } from "oxc-parser";
import { walk } from "./oxc/index.js";
import type { GwenCallee, GwenSourceTransform, TransformEdit } from "./pipeline/types.js";
import { defaultCall } from "./transforms/named-declarator.js";
import { unwrap } from "./transforms/unwrap.js";

const KEPT = "__gwenKept";

/** No side effect: a game still drops an unused one. */
const KEPT_HELPER = `\nfunction ${KEPT}(value) {\n  return value;\n}\n`;

/** The callees a naming unit reads. */
const READ: ReadonlySet<GwenCallee> = new Set<GwenCallee>([
  "defineActor",
  "definePrefab",
  "defineSystem",
  "defineLayout",
]);

export const keepUnread: GwenSourceTransform = {
  name: "gwen:library-keep",
  run(program, ctx) {
    const calls: CallExpression[] = [];
    const exported = defaultCall(program);
    if (exported !== null) calls.push(exported);
    walk(program, {
      enter(node) {
        if (node.type !== "VariableDeclarator" || node.init === null) return;
        const call = unwrap(node.init);
        if (call !== node.init && call.type === "CallExpression") calls.push(call);
      },
    });
    const edits: TransformEdit[] = [];
    for (const call of calls) {
      const callee = ctx.resolveCallee(call);
      if (callee === null || !READ.has(callee)) continue;
      edits.push({ kind: "insert", at: call.start, text: `${KEPT}(` });
      edits.push({ kind: "insert", at: call.end, text: ")" });
    }
    if (edits.length > 0) edits.push({ kind: "insert", at: ctx.code.length, text: KEPT_HELPER });
    return edits;
  },
};
