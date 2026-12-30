/**
 * The modules one module asks for, read from its tree at its one parse. Only lists of strings are
 * kept: the scan and its check read them later with no second parse.
 */
import type { Program } from "oxc-parser";
import { walk } from "../oxc/index.js";

export interface ModuleImports {
  /** The static imports and re-exports, and the literal targets of `import()`. */
  readonly sources: readonly string[];
  /**
   * The relative paths of the static imports and re-exports. An `import()` is not one: the build
   * passes with no file for it when its code is dropped or says `@vite-ignore`.
   */
  readonly relative: readonly string[];
  /** The literal sources of the `require` calls: a CommonJS module imports that way. */
  readonly required: readonly string[];
}

function importsOf(program: Program): ModuleImports {
  const sources = new Set<string>();
  const relative: string[] = [];
  const required: string[] = [];
  walk(program, {
    enter(node) {
      if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration") {
        sources.add(node.source.value);
      } else if (node.type === "ExportNamedDeclaration" && node.source !== null) {
        sources.add(node.source.value);
      } else if (node.type === "ImportExpression" && node.source.type === "Literal") {
        if (typeof node.source.value === "string") sources.add(node.source.value);
      } else if (node.type === "CallExpression" && node.callee.type === "Identifier") {
        const [first] = node.arguments;
        if (node.callee.name !== "require" || first?.type !== "Literal") return;
        if (typeof first.value === "string") required.push(first.value);
      }
    },
  });
  for (const statement of program.body) {
    if (
      statement.type !== "ImportDeclaration" &&
      statement.type !== "ExportAllDeclaration" &&
      statement.type !== "ExportNamedDeclaration"
    ) {
      continue;
    }
    const source = statement.source?.value;
    if (source === undefined) continue;
    if (source.startsWith("./") || source.startsWith("../")) relative.push(source);
  }
  return { sources: [...sources], relative, required };
}

/** By module id, the imports of its last text. They stand for that very text only. */
export class ImportsCache {
  private readonly byId = new Map<string, { code: string; imports: ModuleImports }>();

  /** The imports of `code`. `parse` gives its tree, and is called for a new text only. */
  read(id: string, code: string, parse: () => Program): ModuleImports {
    const kept = this.byId.get(id);
    if (kept?.code === code) return kept.imports;
    const imports = importsOf(parse());
    this.byId.set(id, { code, imports });
    return imports;
  }

  clear(): void {
    this.byId.clear();
  }
}
