/**
 * @file Core build picked from the loaded modules.
 *
 * A module declares the build it needs in `meta.coreBuild.id`. The app reads
 * the declarations after every module is loaded and before any `setup`.
 */

import { formatReceived } from "@gwenjs/schema";
import type { GwenConfigIssue, AnyGwenModule } from "@gwenjs/schema";

/** One module's `meta.coreBuild.id`. */
export interface CoreBuildDeclaration {
  module: string;
  build: string;
}

/** The core build of the project, and the declarations it comes from, in load order. */
export interface CoreBuildResolution {
  build: string;
  declarations: CoreBuildDeclaration[];
}

/** Build of a project where no module and no config value names one. */
const DEFAULT_BUILD = "light";

/** A loaded module, and the module that brings it when the game does not list it. */
interface Loaded {
  readonly mod: AnyGwenModule;
  readonly broughtBy?: string | undefined;
}

/** `"name"`, followed for a brought module by the ones that bring it, up to the listed one. */
function quoted(name: string, loaded: readonly Loaded[]): string {
  const chain = new Set<string>();
  let at = name;
  for (;;) {
    const by = loaded.find((entry) => entry.mod.meta.name === at)?.broughtBy;
    if (by === undefined || chain.has(by)) break;
    chain.add(by);
    at = by;
  }
  const said = [...chain].map((by) => `brought by "${by}"`).join(", ");
  return chain.size === 0 ? `"${name}"` : `"${name}" (${said})`;
}

/** The resolution of a project that has not run module setup. */
export function defaultCoreBuild(): CoreBuildResolution {
  return { build: DEFAULT_BUILD, declarations: [] };
}

/**
 * Picks the core build. `build` is the first declared build; none declared:
 * the explicit `engine.variant` when set, else `light`.
 * One issue per module whose build differs from the first declared, and one
 * when the explicit variant differs from it.
 * Reads `meta.coreBuild` only: it runs no module `setup`.
 *
 * @param loaded The loaded modules, in load order.
 * @param explicit The configured `engine.variant`, or `undefined` when none is set.
 * @returns The resolution, and `issues`: the `engine.variant` conflicts, empty when none.
 */
export function resolveCoreBuild(
  loaded: readonly Loaded[],
  explicit: string | undefined,
): { resolution: CoreBuildResolution; issues: GwenConfigIssue[] } {
  const declarations: CoreBuildDeclaration[] = [];
  for (const { mod } of loaded) {
    const id = mod.meta.coreBuild?.id;
    if (id !== undefined) declarations.push({ module: mod.meta.name, build: id });
  }
  const first = declarations[0];
  if (first === undefined) {
    return { resolution: { build: explicit ?? DEFAULT_BUILD, declarations }, issues: [] };
  }
  const issues: GwenConfigIssue[] = [];
  for (const later of declarations.slice(1)) {
    if (later.build === first.build) continue;
    issues.push({
      path: "engine.variant",
      expected: `one core build for every module ("${first.build}", declared by "${first.module}")`,
      received: `${quoted(first.module, loaded)} declares "${first.build}", ${quoted(later.module, loaded)} declares "${later.build}"`,
      owner: later.module,
      conflictsWith: first.module,
    });
  }
  if (explicit !== undefined && explicit !== first.build) {
    issues.push({
      path: "engine.variant",
      expected: `the core build declared by "${first.module}" ("${first.build}")`,
      received: formatReceived(explicit),
      owner: "@gwenjs/app",
      conflictsWith: first.module,
    });
  }
  return { resolution: { build: first.build, declarations }, issues };
}
