/**
 * What one module takes of its sources, each take with when it counts: the reach of the import
 * binding, of the export specifier or of the statement that holds it. `asks.ts` follows them.
 * A type takes nothing. A bare `import "x"` takes nothing: what it loads runs by itself.
 */
import type { Node, Program } from "oxc-parser";
import { walk } from "../oxc/index.js";
import { specName, type Reach, type ReachAt } from "./reach.js";
import { literalKey } from "./scene-options.js";

/** One name a module takes of a source. */
export interface Take {
  readonly source: string;
  /** The export taken. `null`: every export. */
  readonly name: string | null;
  /** When the take counts. `undefined`: always. */
  readonly reach: Reach | undefined;
  /** The offset of the specifier, expression or statement that takes. */
  readonly at: number;
  /** The name an `import` declaration binds. */
  readonly local?: string | undefined;
}

export interface Takes {
  readonly takes: readonly Take[];
  /** The sources of the `export * from`: they pass on what is asked of the module. */
  readonly stars: readonly string[];
}

/** `reachAt` is the reach of the module. `undefined`: the module is unread. */
export function takesOf(program: Program, reachAt: ReachAt | undefined): Takes {
  const takes: Take[] = [];
  const stars: string[] = [];
  const take = (source: string, name: string | null, at: Node, local?: string): void => {
    takes.push({ source, name, reach: reachAt?.(at.start)?.reach, at: at.start, local });
  };
  walk(program, {
    enter(node) {
      if (node.type === "ImportDeclaration" && node.importKind !== "type") {
        const source = node.source.value;
        for (const spec of node.specifiers) {
          const { name } = spec.local;
          if (spec.type === "ImportNamespaceSpecifier") take(source, null, spec, name);
          else if (spec.type === "ImportDefaultSpecifier") take(source, "default", spec, name);
          else if (spec.importKind !== "type") take(source, specName(spec.imported), spec, name);
        }
      } else if (node.type === "ExportNamedDeclaration" && node.exportKind !== "type") {
        if (node.source === null) return;
        for (const spec of node.specifiers) {
          if (spec.exportKind !== "type") take(node.source.value, specName(spec.local), spec);
        }
      } else if (node.type === "ExportAllDeclaration" && node.exportKind !== "type") {
        if (node.exported === null) stars.push(node.source.value);
        else take(node.source.value, null, node);
      } else if (node.type === "ImportExpression") {
        const source = literalKey(node.source);
        if (source !== null) take(source, null, node);
      } else if (node.type === "CallExpression" && node.callee.type === "Identifier") {
        const [first] = node.arguments;
        if (node.callee.name !== "require" || first === undefined) return;
        const source = first.type === "SpreadElement" ? null : literalKey(first);
        if (source !== null) take(source, null, node);
      } else if (node.type === "TSImportEqualsDeclaration") {
        const from = node.moduleReference;
        if (from.type === "TSExternalModuleReference") take(from.expression.value, null, node);
      }
    },
  });
  return { takes, stars };
}
