/**
 * `gwen:prefab-name` names a `definePrefab` declarator through its options.
 * Options absent: `, { name: "Binding" }` goes after the first argument, never in front of it.
 * An options object literal without a `name` key gets `name: "Binding", ` at its start.
 * Options that are not an object literal, an options object with a `name` key, zero arguments,
 * a spread first argument, `export default` and destructuring are left unchanged.
 */

import type { ObjectExpression } from "oxc-parser";
import { namedDeclarators } from "./named-declarator.js";
import type { GwenSourceTransform, TransformEdit } from "../pipeline/types.js";

function hasNameKey(object: ObjectExpression): boolean {
  for (const property of object.properties) {
    if (property.type !== "Property" || property.computed) continue;
    if (property.key.type === "Identifier" && property.key.name === "name") return true;
    if (
      property.key.type === "Literal" &&
      typeof property.key.value === "string" &&
      property.key.value === "name"
    ) {
      return true;
    }
  }
  return false;
}

export const prefabName: GwenSourceTransform = {
  name: "gwen:prefab-name",
  run(program, ctx) {
    const edits: TransformEdit[] = [];
    for (const hit of namedDeclarators(program, ctx, "definePrefab")) {
      // A definer is named by `gwen:actor-name`, never through `{ name }`.
      if (ctx.definerOf(hit.call) !== null) continue;
      const [first, options] = hit.call.arguments;
      if (first === undefined || first.type === "SpreadElement") continue;
      if (options === undefined) {
        edits.push({ kind: "insert", at: first.end, text: `, { name: "${hit.name}" }` });
        continue;
      }
      if (options.type !== "ObjectExpression" || hasNameKey(options)) continue;
      const head = options.properties[0];
      if (head === undefined) {
        edits.push({ kind: "insert", at: options.start + 1, text: ` name: "${hit.name}" ` });
        continue;
      }
      edits.push({ kind: "insert", at: head.start, text: `name: "${hit.name}", ` });
    }
    return edits;
  },
};
