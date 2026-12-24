/**
 * @file The actor whose factory is running. It lives in this layer so that hooks, systems and
 * tweens read it without importing the actor layer.
 */

import type { EntityId } from "../engine/engine-api";
import type { ScopeEngine } from "./scope.js";

/** What the running actor factory shows to the layers under it. */
export interface CurrentActor {
  readonly entityId: EntityId;
  readonly engine: ScopeEngine;
  /** `_release` runs when the actor goes back to its pool. */
  readonly instance: { readonly _release: (() => void)[] };
}

/**
 * `slot` is the actor slot of the actor layer, which puts it here when it loads. It stays null in
 * a build with no actor.
 * @internal
 */
export const _currentActor: { slot: { get(): CurrentActor | null } | null } = { slot: null };
