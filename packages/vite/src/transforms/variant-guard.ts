/**
 * `gwen:variant-guard` raises `VITE:VARIANT_REQUIRED` when a project module value-imports a
 * package (or a subpath of one) whose `./module` declares a core build (`meta.coreBuild.id`)
 * and the resolved build differs from it, or no module of the app has the package's name: it is
 * not in `modules` and brought by no module.
 * It raises `VITE:MODULE_NOT_LISTED` for a package that only exports a module and that nothing
 * installs (`unlisted-module.ts`).
 * It never edits the source.
 *
 * Checked: `import`, `export ... from`, `export * from`, `import("literal")` (a string or a
 * template without substitution) and `import x = require("literal")`.
 * Allowed: type-only forms, packages that declare no build (or `light`), and modules outside
 * the project root.
 * Not checked: `require()` calls and `import(expr)` with a computed source.
 */

import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Expression, Program, StringLiteral, TSModuleReference } from "oxc-parser";
import type { GwenEngineConfig } from "@gwenjs/schema";
import { ViteErrorCodes } from "../errors.generated.js";
import { walk, type Node } from "../oxc/index.js";
import { parseModule, pathWithoutQuery } from "../pipeline/parse.js";
import type { GwenSourceTransform, TransformEdit } from "../pipeline/types.js";
import { scanLocalPluginFiles } from "../plugins/local-plugins.js";
import { bareName, createPackageBuildLookup } from "./package-build.js";
import { createUnlistedCheck, listingLines, type UnlistedOptions } from "./unlisted-module.js";

export { installedBy } from "./unlisted-module.js";

type Variant = GwenEngineConfig["variant"];

export interface VariantGuardOptions {
  /** Project root. Only modules under it are checked. */
  readonly root: string;
  /** Resolved engine variant of the build. */
  readonly variant: Variant;
  /** Names of `GwenApp.modules`: the modules listed in `modules` and those they bring. */
  readonly declaredModules: readonly string[];
  /** Absent: a module left out of `modules` is not refused. */
  readonly unlisted?: UnlistedOptions;
}

/** One module reference: the node to point at and the specifier text. */
interface Reference {
  readonly node: { readonly start: number; readonly end: number };
  readonly spec: string;
}

const NO_EDITS: readonly TransformEdit[] = [];

/** An empty list (`import "p"`, `export {} from "p"`) is a value import: it runs the module. */
function anyValue(kinds: readonly string[]): boolean {
  if (kinds.length === 0) return true;
  return kinds.some((kind) => kind !== "type");
}

function fromLiteral(literal: StringLiteral): Reference {
  return { node: literal, spec: literal.value };
}

function fromDynamicSource(source: Expression): Reference | null {
  if (source.type === "Literal") {
    return typeof source.value === "string" ? { node: source, spec: source.value } : null;
  }
  if (source.type !== "TemplateLiteral") return null;
  const only = source.quasis[0];
  // A substitution always adds a quasi, so one quasi means no substitution.
  if (only === undefined || source.quasis.length !== 1) return null;
  const cooked = only.value.cooked;
  return typeof cooked === "string" ? { node: source, spec: cooked } : null;
}

function fromModuleReference(reference: TSModuleReference): Reference | null {
  if (reference.type !== "TSExternalModuleReference") return null;
  return fromLiteral(reference.expression);
}

/** The reference a node makes at run time, or `null` for a type-only form or no source. */
function valueReference(node: Node): Reference | null {
  switch (node.type) {
    case "ImportDeclaration": {
      const kinds = node.specifiers.map((specifier) =>
        specifier.type === "ImportSpecifier" ? (specifier.importKind ?? "value") : "value",
      );
      if (node.importKind === "type" || !anyValue(kinds)) return null;
      return fromLiteral(node.source);
    }
    case "ExportAllDeclaration":
      if (node.exportKind === "type") return null;
      return fromLiteral(node.source);
    case "ExportNamedDeclaration": {
      if (node.source === null || node.exportKind === "type") return null;
      const kinds = node.specifiers.map((specifier) => specifier.exportKind ?? "value");
      if (!anyValue(kinds)) return null;
      return fromLiteral(node.source);
    }
    case "ImportExpression":
      return fromDynamicSource(node.source);
    case "TSImportEqualsDeclaration":
      if (node.importKind === "type") return null;
      return fromModuleReference(node.moduleReference);
    default:
      return null;
  }
}

/** The value references of a module, in source order. */
function valueReferences(program: Program): Reference[] {
  const references: Reference[] = [];
  walk(program, {
    enter(node) {
      const reference = valueReference(node);
      if (reference !== null) references.push(reference);
    },
  });
  return references;
}

/** The packages the local plugin files import by value, or `null` while one does not parse. */
function pluginImports(root: string, dir: string | false): ReadonlySet<string> | null {
  const names = new Set<string>();
  for (const file of dir === false ? [] : scanLocalPluginFiles(resolve(root, dir))) {
    const code = readFileSync(file, "utf-8");
    let program: Program;
    try {
      ({ program } = parseModule(file, code));
    } catch {
      // The transform of that file raises its own error: no refusal may come before it.
      return null;
    }
    for (const { spec } of valueReferences(program)) names.add(bareName(spec) ?? spec);
  }
  return names;
}

/** The root as the module ids spell it: absolute, symlinks resolved when the path exists. */
function normalizeRoot(root: string): string {
  const resolved = resolve(root);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

/** Path of `id` under `root` with `/` separators, or `null` when `id` is outside it. */
function relativeToRoot(root: string, id: string): string | null {
  const path = relative(root, pathWithoutQuery(id));
  if (isAbsolute(path)) return null;
  const posix = path.split(sep).join("/");
  if (posix === ".." || posix.startsWith("../")) return null;
  return posix;
}

export function createVariantGuard(options: VariantGuardOptions): GwenSourceTransform {
  const root = normalizeRoot(options.root);
  const lookup = createPackageBuildLookup(root);
  const declared = new Set(options.declaredModules);
  const installed = options.unlisted;
  const unlisted =
    installed &&
    createUnlistedCheck(lookup, declared, installed, () =>
      pluginImports(root, installed.pluginsDir),
    );
  return {
    name: "gwen:variant-guard",
    async run(program, ctx) {
      const rel = relativeToRoot(root, ctx.id);
      if (rel === null) return NO_EDITS;
      const references = valueReferences(program);
      // In source order: the first offender raises, so an earlier allowed import never moves it.
      for (const reference of references) {
        const { spec } = reference;
        const build = await lookup.buildOf(spec);
        if (build === null) {
          const refused = await unlisted?.(rel, spec);
          if (!refused) continue;
          ctx.raise(
            ViteErrorCodes.MODULE_NOT_LISTED,
            reference.node,
            `${rel} imports ${spec}${refused.why}`,
            refused.fix,
          );
        }
        const pkg = bareName(spec) ?? spec;
        const listing = declared.has(pkg) ? "" : ` In gwen.config.ts: ${listingLines(pkg)}.`;
        if (build !== options.variant) {
          ctx.raise(
            ViteErrorCodes.VARIANT_REQUIRED,
            reference.node,
            `${rel} imports ${spec}, which needs the "${build}" variant; the build is "${options.variant}".${listing}`,
            `Add "${pkg}" to modules in gwen.config.ts (the variant follows), or remove the import.`,
          );
        }
        if (!declared.has(pkg)) {
          ctx.raise(
            ViteErrorCodes.VARIANT_REQUIRED,
            reference.node,
            `${rel} imports ${spec}, but "${pkg}" is not in modules and brought by no module (the build is "${options.variant}").${listing}`,
            `Add "${pkg}", or a kit that brings it, to modules in gwen.config.ts, or remove the import.`,
          );
        }
      }
      return NO_EDITS;
    },
  };
}
