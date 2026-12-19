// packages/renderer-core/src/use-viewport-manager.ts
/**
 * @file useViewportManager — composable accessor for ViewportManager.
 *
 * Use inside `defineSystem`, `defineActor`, or `defineScene` setup functions.
 * Provided by `gwen:viewports`. Declare `viewportManager` in `requires.services`
 * or `requires.optional` on a plugin that reads it during setup.
 *
 * With the `scenes` build flag on, the manager it gives records what the current scope writes:
 * when the scope ends, each viewport it set or removed is back as it was, or as the scope below it
 * left it (a viewport it added is removed). Outside a scope the writes stay.
 *
 * @example
 * ```ts
 * const viewports = useViewportManager()
 * onEvent('player2:joined', () => {
 *   viewports.set('p1', { x: 0, y: 0, width: 0.5, height: 1 })
 * })
 * ```
 */

import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope, ViewportRegion } from "@gwenjs/schema";
import { useService } from "#gwen/system";
import { ScopeOwners } from "./scope-owners.js";
import type { ViewportManager } from "./viewport-manager.js";

/** The build flag of scenes (undefined in tests and plain Node: on). */
const SCENES: boolean = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;

/** Per viewport id, the region it holds (`undefined`: absent). */
const owners = /* @__PURE__ */ new ScopeOwners<ViewportRegion | undefined>();

/** A manager that forwards to `shared` and records what `scope` writes. `null`: records nothing. */
function ownedBy(shared: ViewportManager, scope: IGwenScope | null): ViewportManager {
  const write = (id: string, region: ViewportRegion | undefined): void => {
    const put = (next: ViewportRegion | undefined): void =>
      next === undefined ? shared.remove(id) : shared.set(id, next);
    if (scope === null) put(region);
    else owners.claim(shared, id, scope, shared.get(id)?.region, put).write(region, put);
  };
  return {
    set: (id, region) => write(id, region),
    remove: (id) => (shared.get(id) === undefined ? undefined : write(id, undefined)),
    get: (id) => shared.get(id),
    getAll: () => shared.getAll(),
  };
}

/** Resolve the shared {@link ViewportManager} from the current engine context. */
export function useViewportManager(): ViewportManager {
  const shared = useService("viewportManager");
  return SCENES ? ownedBy(shared, getCurrentScope()) : shared;
}
