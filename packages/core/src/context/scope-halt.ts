/**
 * @file Scene ownership of scopes, per engine.
 *
 * An engine whose scene runtime called {@link enableScopeOwnership} owns a frame slot: the scope
 * of the only awake scene, or null with none or several. A scope born on such an engine reads the
 * scene it was born under as `owner`. An engine that never enabled it has no slot: its scopes
 * read `owner` null. Nothing here is process-wide.
 */

import { _setCurrentScope, getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";
import type { GwenScope } from "./scope.js";

/** The scene scope a frame runs under, and the scenes awake on one engine. */
interface FrameSlot {
  /** The scope of the only awake scene, or null with none or several. */
  scope: GwenScope | null;
  /** The scene scopes entered and not destroyed, in entry order. */
  readonly awake: GwenScope[];
}

const slots = new WeakMap<object, FrameSlot>();

/** Turn scene ownership on for `engine` (the real engine). A second call changes nothing. */
export function enableScopeOwnership(engine: object): void {
  if (!slots.has(engine)) slots.set(engine, { scope: null, awake: [] });
}

/** Set the slot from the awake scenes: one scene is the slot, none or several leave it null. */
function refresh(slot: FrameSlot): void {
  slot.scope = slot.awake.length === 1 ? (slot.awake[0] ?? null) : null;
}

/** `scene` is entered: it counts as awake. A no-op on an engine without ownership. */
export function wakeScene(engine: object, scene: GwenScope): void {
  const slot = slots.get(engine);
  if (slot === undefined || slot.awake.includes(scene)) return;
  slot.awake.push(scene);
  refresh(slot);
}

/** `scene` is destroyed: it leaves the awake scenes. A no-op when it was never awake. */
export function sleepScene(engine: object, scene: GwenScope): void {
  const slot = slots.get(engine);
  const at = slot === undefined ? -1 : slot.awake.indexOf(scene);
  if (slot === undefined || at === -1) return;
  slot.awake.splice(at, 1);
  refresh(slot);
}

/**
 * The scene that owns a scope born now on `engine`: `ambient` when it is a scene scope, else the
 * owner of `ambient`, else the scene of the frame slot. Null when the engine has no ownership.
 */
export function ownerOfBorn(engine: object, ambient: GwenScope | null): GwenScope | null {
  const slot = slots.get(engine);
  if (slot === undefined) return null;
  if (ambient === null) return slot.scope;
  if (ambient.meta.type === "scene") return ambient;
  return ambient.owner ?? slot.scope;
}

/**
 * A frame starts on `engine`: its slot scope becomes the current scope. Returns the scope that was
 * current, for {@link leaveFrame}. An engine without a slot scope leaves the current scope alone.
 */
export function enterFrame(engine: object): IGwenScope | null {
  const previous = getCurrentScope();
  const scope = slots.get(engine)?.scope;
  if (scope !== undefined && scope !== null) _setCurrentScope(scope);
  return previous;
}

/** The frame ends: the scope that was current at {@link enterFrame} is current again. */
export function leaveFrame(previous: IGwenScope | null): void {
  _setCurrentScope(previous);
}
