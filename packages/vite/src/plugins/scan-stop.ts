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
import type { ModuleImports } from "../features/module-imports.js";
import { parseModule, pathWithoutQuery, scriptPath } from "../pipeline/parse.js";

/** The imports of a module as the bundler gets it: its text is parsed if it is not already. */
function importsOf(graph: FeatureGraph, id: string, code: string): ModuleImports {
  // A `.cjs` file parses as CommonJS.
  const path = pathWithoutQuery(id).endsWith(".cjs") ? id : scriptPath(id);
  return graph.imports.read(id, code, () => parseModule(path, code).program);
}

/** True when no resolver finds one of them: the bundler fails the module for it. */
async function lacksImport(
  context: Rolldown.PluginContext,
  graph: FeatureGraph,
  code: string,
  id: string,
): Promise<boolean> {
  for (const source of importsOf(graph, id, code).relative) {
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
      if (code !== null && !(await lacksImport(context, graph, code, id))) return;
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
  const { required, sources } = importsOf(graph, id, code);
  for (const source of required) {
    // A package can give a `require` another file than an import.
    watch(await context.resolve(source, id, { kind: "require-call" }));
  }
  for (const source of sources) watch(await context.resolve(source, id));
}
