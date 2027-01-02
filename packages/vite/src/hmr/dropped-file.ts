/**
 * @file The delete of a file the page already dropped (#2310). Vite reads a module with no importer
 * as "nothing accepts this" and reloads the page, though the page has pruned it.
 */
import type { EnvironmentModuleNode, HotUpdateOptions } from "vite";

/** What an update saw imported. A node is of one environment of one server, so is its note. */
const imported = new WeakSet<EnvironmentModuleNode>();

/** The modules of a hot update Vite has to handle: a delete leaves out those the page dropped. */
export function withoutDropped(
  type: HotUpdateOptions["type"],
  modules: readonly EnvironmentModuleNode[],
): EnvironmentModuleNode[] {
  const children = modules.flatMap((module) => [...module.importedModules]);
  if (type !== "delete") {
    for (const child of children) imported.add(child);
    return [...modules];
  }
  // It lost its importer by this delete: Vite never pruned it, so the page still holds it.
  for (const child of children) if (child.importers.size === 0) imported.delete(child);
  // Imported at an update and by nothing now: an update took its last importer away.
  return modules.filter((module) => module.importers.size > 0 || !imported.has(module));
}
