/**
 * @file Swap control behind hot-replacing an actor. Dev only: `defineActor` builds the control
 * under `__GWEN_DEV__`, so a production build allocates none and stores no props.
 *
 * @module
 */

import { createDisposable } from "../disposable.js";
import {
  HOT_ACTOR,
  HOT_ACTOR_OWNER,
  fillActorDev,
  type HotActorControl,
} from "../actor/runtime/dev-seam.js";
import type { ActorDefinition } from "../actor/runtime/types.js";
import { trackLayout } from "./layout-installs.js";
import type { GwenPlugin } from "../engine/engine-types.js";
import type { GwenEngineDisposablesFacet } from "../engine/types/engine.js";
import { isRecord } from "../utils/guards.js";

/** A definition in a dev build. */
export interface HotActorDefinition<Props, PublicAPI> extends ActorDefinition<Props, PublicAPI> {
  readonly [HOT_ACTOR]: HotActorControl<Props, PublicAPI>;
}

function isHotActor<Props, PublicAPI>(
  definition: ActorDefinition<Props, PublicAPI>,
): definition is HotActorDefinition<Props, PublicAPI> {
  return HOT_ACTOR in definition;
}

/** Swap control of a definition. Undefined for one `defineActor` did not make, or in a prod build. */
export function actorControlOf<Props, PublicAPI>(
  definition: ActorDefinition<Props, PublicAPI>,
): HotActorControl<Props, PublicAPI> | undefined {
  return isHotActor(definition) ? definition[HOT_ACTOR] : undefined;
}

/**
 * Make a `useActor` handle forget the public API methods it cached when `definition` is swapped.
 * The engine drops the listener when it stops.
 */
export function trackActorHandle<Props, PublicAPI>(
  definition: ActorDefinition<Props, PublicAPI>,
  engine: GwenEngineDisposablesFacet,
  drop: () => void,
): void {
  const control = actorControlOf(definition);
  if (control === undefined || engine.disposables.closed) return;
  engine.disposables.add("hot-actor-handle", createDisposable(control.listen(drop)));
}

/** A plugin that may carry the actor definition a dev build stored on it. */
interface MaybeHotOwner {
  readonly [HOT_ACTOR_OWNER]?: unknown;
}

function isActorDefinition(value: unknown): value is ActorDefinition<unknown, unknown> {
  if (!isRecord(value)) return false;
  if (!("__actorName__" in value) || !("plugin" in value)) return false;
  return typeof value.__actorName__ === "string";
}

/** Actor definition that owns `plugin`. Undefined for a system or a dependency. */
export function actorOwnerOf(
  plugin: GwenPlugin & MaybeHotOwner,
): ActorDefinition<unknown, unknown> | undefined {
  const value = plugin[HOT_ACTOR_OWNER];
  return isActorDefinition(value) ? value : undefined;
}

/** Put the dev side in the actor layer. `installDev` calls it. */
export function installActorDev(): void {
  fillActorDev({ trackActorHandle, trackLayout });
}
