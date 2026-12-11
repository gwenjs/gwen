/**
 * Disabled bodies, shared by both dimensions.
 *
 * The engine drains `(slot, code)` pairs of the bodies it disabled. The dimension supplies the
 * owner lookup, the plugin name and its own hook name.
 */

import { reportRejectedHook } from "@gwenjs/core";
import type { EntityId } from "@gwenjs/schema";
import type { OwnerLookup } from "./ownership.js";

/** Why the engine disabled a body. */
export type DisabledBodyReason = "non-finite" | "out-of-bounds" | "velocity";

/** The payload of a `body-disabled` hook. */
export interface DisabledBodyEvent {
  readonly entity: EntityId;
  readonly reason: DisabledBodyReason;
}

type RejectionHost = NonNullable<Parameters<typeof reportRejectedHook>[0]>;

/** The part of an engine the emit loop uses. A `GwenEngine` fits. */
export interface DisabledBodyHost<K extends `${string}:body-disabled`> extends RejectionHost {
  readonly hooks: { callHook(hook: K, event: DisabledBodyEvent): unknown };
}

/** Maps an engine reason code to its name. Any other code gives `undefined`. */
export function decodeDisabledBodyReason(code: number): DisabledBodyReason | undefined {
  if (code === 0) return "non-finite";
  if (code === 1) return "out-of-bounds";
  if (code === 2) return "velocity";
  return undefined;
}

/**
 * Fires `hook` once per `(slot, code)` pair of `raw`, in array order, with `{ entity, reason }`.
 * `raw` is already drained. A pair with an unknown code or an unowned slot is skipped, and so is a
 * trailing odd value. With no engine nothing fires. A rejected handler is reported on the error
 * bus under `plugin`. Allocates one event per fired hook and nothing else.
 */
export function emitDisabledBodies<K extends `${string}:body-disabled`>(
  raw: Uint32Array,
  owners: OwnerLookup,
  engine: DisabledBodyHost<NoInfer<K>> | null,
  plugin: string,
  hook: K,
): void {
  if (engine === null) return;
  for (let index = 0; index + 1 < raw.length; index += 2) {
    const slot = raw[index];
    const code = raw[index + 1];
    if (slot === undefined || code === undefined) continue;
    const reason = decodeDisabledBodyReason(code);
    if (reason === undefined) continue;
    const entity = owners.get(slot);
    if (entity === undefined) continue;
    reportRejectedHook(engine, plugin, hook, engine.hooks.callHook(hook, { entity, reason }));
  }
}
