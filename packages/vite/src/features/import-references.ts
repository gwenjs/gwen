/**
 * Tells an import from another binding of the same name: a minifier reuses the short name of a
 * renamed import for params, locals and members.
 */
import type { Program } from "oxc-parser";
import { walk } from "../oxc/index.js";
import { createScopeIndex } from "../pipeline/scope-index.js";

/**
 * The starts of the declarations of a block the scope index opens no scope for: a `case` with no
 * braces, a `namespace`. The index lets such a name cover the code around that block too.
 */
export function looseDeclarations(program: Program): ReadonlySet<number> {
  const starts = new Set<number>();
  walk(program, {
    enter(node) {
      const statements =
        node.type === "SwitchCase"
          ? node.consequent
          : node.type === "TSModuleBlock"
            ? node.body
            : [];
      for (const statement of statements) {
        const own = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
        // The index holds a class at its name, the others at their first character.
        const at = own?.type === "ClassDeclaration" ? own.id : own;
        if (at) starts.add(at.start);
      }
    },
  });
  return starts;
}

/** What an identifier means: the import, another binding, or a name the scan cannot decide. */
export type ImportReference = "import" | "doubt" | "no";

/** Reads the identifier at `start`. The scopes are built on the first call. */
export function importReferences(program: Program): (start: number) => ImportReference {
  const scope = createScopeIndex(program);
  let loose: ReadonlySet<number> | undefined;
  return (start) => {
    const binding = scope.declarationAt(start);
    if (binding === null || binding === undefined) return "no";
    if (binding.type === "Import") return "import";
    // A param starts where its function does, which can be a loose one: the param is not.
    if (binding.type === "FunctionParam") return "no";
    loose ??= looseDeclarations(program);
    return loose.has(binding.start) ? "doubt" : "no";
  };
}
