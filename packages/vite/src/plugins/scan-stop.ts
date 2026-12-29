/**
 * Lets the feature scan of a build go when a module it waits for fails. The bundler says nothing
 * then: no `moduleParsed` for that module, and no `buildEnd` while another module waits.
 *
 * `this.load` tells: it resolves on a failed module too. It has no code when its `load`, its
 * `transform` or its parse threw. It has its code, and is never parsed, when an import was not
 * found. `this.load` breaks the build on an external id: only what its importer resolves as
 * internal is loaded.
 */
import type { Rolldown } from "vite";
import type { FeatureGraph } from "../features/graph.js";
import { importSourcesOf } from "../features/scan.js";
import { walk } from "../oxc/index.js";
import { isScriptModule, parseModule, pathWithoutQuery } from "../pipeline/parse.js";

/** The syntax tree of a module as the bundler gets it. */
function programOf(code: string, id: string) {
  const path = pathWithoutQuery(id);
  // A `.cjs` file parses as CommonJS. A virtual module has no extension: it is plain JavaScript.
  return parseModule(isScriptModule(id) || path.endsWith(".cjs") ? id : `${path}.js`, code).program;
}

/**
 * The relative paths of the static imports and re-exports of a module. An `import()` is not one:
 * the build passes with no file for it when its code is dropped or says `@vite-ignore`.
 */
function relativeImports(code: string, id: string): string[] {
  const sources: string[] = [];
  for (const statement of programOf(code, id).body) {
    if (
      statement.type !== "ImportDeclaration" &&
      statement.type !== "ExportAllDeclaration" &&
      statement.type !== "ExportNamedDeclaration"
    ) {
      continue;
    }
    const source = statement.source?.value;
    if (source === undefined) continue;
    if (source.startsWith("./") || source.startsWith("../")) sources.push(source);
  }
  return sources;
}

/** The literal sources of the `require` calls of a module: a CommonJS one imports that way. */
function requiredSources(code: string, id: string): string[] {
  if (!code.includes("require")) return [];
  const sources: string[] = [];
  walk(programOf(code, id), {
    enter(node) {
      if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return;
      if (node.callee.name !== "require") return;
      const [first] = node.arguments;
      if (first?.type === "Literal" && typeof first.value === "string") sources.push(first.value);
    },
  });
  return sources;
}

/** True when no resolver finds one of them: the bundler fails the module for it. */
async function lacksImport(
  context: Rolldown.PluginContext,
  code: string,
  id: string,
): Promise<boolean> {
  for (const source of relativeImports(code, id)) {
    if ((await context.resolve(source, id)) === null) return true;
  }
  return false;
}

/**
 * Loads a module the scan waits for, and stops the scan when that module failed. `build` is the
 * one that asked, read before any wait: a check can end in the next build.
 */
export function watchLoad(
  context: Rolldown.PluginContext,
  graph: FeatureGraph,
  resolved: Rolldown.ResolvedId,
  build: number,
): void {
  context
    .load(resolved)
    .then(async ({ id, code }) => {
      if (!graph.awaits(id)) return;
      // Not parsed yet is not failed: its imports may still be resolving.
      if (code !== null && !(await lacksImport(context, code, id))) return;
      graph.fail(id, build);
    })
    // Nothing sure is known: the scan goes on.
    .catch(() => {});
}

/**
 * Watches the modules of `fresh` a parsed module imports. They are found as that module resolves
 * them: an id alone does not say that a module is internal.
 */
export async function watchImports(
  context: Rolldown.PluginContext,
  graph: FeatureGraph,
  { id, code }: { readonly id: string; readonly code: string | null },
  fresh: ReadonlySet<string>,
): Promise<void> {
  if (code === null || fresh.size === 0) return;
  const build = graph.build;
  const watch = (resolved: Rolldown.ResolvedId | null): void => {
    if (resolved === null || resolved.external !== false) return;
    if (fresh.has(resolved.id)) watchLoad(context, graph, resolved, build);
  };
  // The `require` calls first: the other reading refuses a `return` at the top of CommonJS.
  for (const source of requiredSources(code, id)) {
    // A package can give a `require` another file than an import.
    watch(await context.resolve(source, id, { kind: "require-call" }));
  }
  for (const source of importSourcesOf(code, id)) watch(await context.resolve(source, id));
}
