/**
 * `gwen:library-keep`: the last naming unit of `gwenLibrary()`.
 *
 * A default export and a wrapped call (`satisfies`, `as`, parentheses) get no `deps`, and some
 * get no name (`named-declarator.ts`). Once bundled, both are a plain `var X = define…()`, which
 * a second pass would name, give `deps`, or refuse. Each such call goes through an identity
 * function: no unit reads a define call there. The system and layout units read a `const` only:
 * a bundle keeps one inside a function.
 */

import type { CallExpression } from "oxc-parser";
import { walk } from "./oxc/index.js";
import type { GwenCallee, GwenSourceTransform, TransformEdit } from "./pipeline/types.js";
import { defaultCall } from "./transforms/named-declarator.js";
import { unwrap } from "./transforms/unwrap.js";

const KEPT = "__gwenKept";

const KEPT_HELPER = `
function ${KEPT}(value) {
  return value;
}
`;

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
      // Pure: an unused one still leaves the bundle of a game.
      edits.push({ kind: "insert", at: call.start, text: `/* @__PURE__ */ ${KEPT}(` });
      edits.push({ kind: "insert", at: call.end, text: ")" });
    }
    if (edits.length > 0) edits.push({ kind: "insert", at: ctx.code.length, text: KEPT_HELPER });
    return edits;
  },
};
