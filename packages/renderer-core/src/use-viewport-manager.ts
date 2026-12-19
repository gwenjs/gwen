// packages/renderer-core/src/use-viewport-manager.ts
/**
 * @file useViewportManager — composable accessor for ViewportManager.
 *
 * Use inside `defineSystem`, `defineActor`, or `defineScene` setup functions.
 * Provided by `gwen:viewports`. Declare `viewportManager` in `requires.services`
 * or `requires.optional` on a plugin that reads it during setup.
 *
 * With the `scenes` build flag on, the manager it gives records what the current scope
 * writes: when the scope ends, each viewport it set or removed is back as it was
 * (a viewport it added is removed). Outside a scope the writes stay.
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
import type { ViewportManager } from "./viewport-manager.js";

/** The build flag of scenes (undefined in tests and plain Node: on). */
const SCENES: boolean = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;

/** Per scope, the region each viewport it wrote had before its first write (`undefined`: absent). */
const written = new WeakMap<IGwenScope, Map<string, ViewportRegion | undefined>>();

/** The record of `scope`, made on its first write, with the restore registered once. */
function recordOf(
  scope: IGwenScope,
  shared: ViewportManager,
): Map<string, ViewportRegion | undefined> {
  const known = written.get(scope);
  if (known !== undefined) return known;
  const before = new Map<string, ViewportRegion | undefined>();
  written.set(scope, before);
  scope.onCleanup(() => {
    for (const [id, region] of before) {
      if (region === undefined) shared.remove(id);
      else shared.set(id, region);
    }
  });
  return before;
}

/** A manager that forwards to `shared` and records what `scope` writes. `null`: records nothing. */
function ownedBy(shared: ViewportManager, scope: IGwenScope | null): ViewportManager {
  const remember = (id: string): void => {
    if (scope === null) return;
    const before = recordOf(scope, shared);
    if (before.has(id)) return;
    const current = shared.get(id);
    before.set(id, current === undefined ? undefined : { ...current.region });
  };
  return {
    set(id, region) {
      remember(id);
      shared.set(id, region);
    },
    remove(id) {
      if (shared.get(id) !== undefined) remember(id);
      shared.remove(id);
    },
    get: (id) => shared.get(id),
    getAll: () => shared.getAll(),
  };
}

/** Resolve the shared {@link ViewportManager} from the current engine context. */
export function useViewportManager(): ViewportManager {
  const shared = useService("viewportManager");
  return SCENES ? ownedBy(shared, getCurrentScope()) : shared;
}
