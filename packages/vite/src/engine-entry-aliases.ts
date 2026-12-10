import { ENGINE_ENTRIES } from "./pipeline/canonical.js";

/** One Vite or Vitest `resolve.alias` row: the exact id of an engine entry and where it points. */
interface EngineEntryAlias {
  find: RegExp;
  replacement: string;
}

/**
 * Aliases that resolve each `#gwen/<x>` engine entry to its core module, for a Vite or Vitest
 * config that does not use the GWEN plugin. One row per entry of the table. `replacement` is
 * `resolve(target)` when `resolve` is given (for example the source file of the target), else the
 * target specifier (`@gwenjs/core/system`).
 */
export function engineEntryAliases(
  resolve: (target: string) => string = (target) => target,
): EngineEntryAlias[] {
  return ENGINE_ENTRIES.map((entry) => ({
    find: new RegExp(`^${entry.id}$`),
    replacement: resolve(entry.target),
  }));
}
