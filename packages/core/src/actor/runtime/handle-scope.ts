/**
 * @file The scope-end guard of a creating handle: a handle whose scope was disposed, or is asleep
 * (a kept scene under another), creates nothing. Checked before anything runs.
 */

import type { IGwenScope, ScopeEndReason, SpawnAfterScopeEndDetail } from "@gwenjs/schema";
import { GwenScope } from "../../context/scope.js";
import { GwenActorError } from "../../core/error-classes/actor";
import { ActorErrorCodes } from "../../errors.generated";

/** `CORE:ACTOR_SPAWN_AFTER_SCOPE_END`, with the reason and the scope name. */
export class GwenSpawnAfterScopeEndError
  extends GwenActorError
  implements SpawnAfterScopeEndDetail
{
  readonly reason: ScopeEndReason;
  /** Name of the scope that made the handle (the scene name for a scene scope). */
  readonly scope: string;

  constructor(composable: string, reason: ScopeEndReason, scope: string) {
    super(
      ActorErrorCodes.SPAWN_AFTER_SCOPE_END,
      `${composable} was called after its scope "${scope}" ${reason === "disposed" ? "ended" : "went to sleep"}. Nothing was created.`,
      {
        composable,
        hint: __GWEN_DEV__
          ? "Create from onEnter, a system or an actor of that scope, or stop the timer in onExit."
          : undefined,
      },
    );
    this.name = "GwenSpawnAfterScopeEndError";
    this.reason = reason;
    this.scope = scope;
  }
}

/** The scope a handle was made under, and whether it was disposed. */
export interface ScopeWatch {
  readonly scope: IGwenScope;
  ended: boolean;
}

/** The name an error gives a scope: its scene, else its name, else its id. */
export function scopeName(scope: IGwenScope): string {
  return scope.scene ?? scope.meta.name ?? scope.meta.id;
}

/** Watch `scope` (the current one by default). `null` when no scope: such a handle is never refused. */
export function watchScope(scope: IGwenScope | null = GwenScope.current()): ScopeWatch | null {
  if (scope === null) return null;
  const watch: ScopeWatch = { scope, ended: false };
  scope.onCleanup(() => {
    watch.ended = true;
  });
  return watch;
}

/** The error of a scope that ended or sleeps, `null` while it is open. */
export function scopeEndError(
  scope: IGwenScope,
  ended: boolean,
  composable: string,
): GwenSpawnAfterScopeEndError | null {
  const reason: ScopeEndReason | null = ended
    ? "disposed"
    : scope.state === "asleep"
      ? "asleep"
      : null;
  return reason === null
    ? null
    : new GwenSpawnAfterScopeEndError(composable, reason, scopeName(scope));
}

/**
 * Refuse a creation through a handle whose scope ended.
 * @throws {GwenSpawnAfterScopeEndError} `CORE:ACTOR_SPAWN_AFTER_SCOPE_END`, reason `disposed` or `asleep`.
 */
export function assertScopeOpen(watch: ScopeWatch | null, composable: string): void {
  if (watch === null) return;
  const error = scopeEndError(watch.scope, watch.ended, composable);
  if (error !== null) throw error;
}
