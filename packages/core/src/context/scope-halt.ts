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
  /** Frames of this engine in flight. */
  open: number;
  /** Run once, in order, when the last of those frames ends. */
  readonly after: (() => void)[];
}

const slots = new WeakMap<object, FrameSlot>();

/** Turn scene ownership on for `engine` (the real engine). A second call changes nothing. */
export function enableScopeOwnership(engine: object): void {
  if (!slots.has(engine)) slots.set(engine, { scope: null, awake: [], open: 0, after: [] });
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

/**
 * The scene that owns a scope born now on `engine`: `ambient` when it is a scene scope, else the
 * owner of `ambient`. `ambient` is the scope current at birth, or null when none is current or it
 * belongs to another engine. Null when the engine has no ownership. A frame makes its scene current
 * ({@link enterFrame}), so a scope born between frames has no owner.
 */
export function ownerOfBorn(engine: object, ambient: GwenScope | null): GwenScope | null {
  if (ambient === null || !slots.has(engine)) return null;
  return ambient.meta.type === "scene" ? ambient : ambient.owner;
}

/** Frames of any engine that set the current scope and have not ended. */
let framesOpen = 0;
/** The scope that was current when the first of those frames began. */
let outsideFrames: IGwenScope | null = null;

/**
 * A frame starts on `engine`: it counts as open, and its slot scope becomes the current scope.
 * Returns true when the scope was set. The frame calls {@link leaveFrame} either way. An engine
 * without a slot changes nothing.
 */
export function enterFrame(engine: object): boolean {
  const slot = slots.get(engine);
  if (slot === undefined) return false;
  slot.open++;
  const scope = slot.scope;
  if (scope === null) return false;
  if (framesOpen++ === 0) outsideFrames = getCurrentScope();
  _setCurrentScope(scope);
  return true;
}

/**
 * Run `run` once, when the frame in flight on `engine` ends, after the scope current before it is
 * back. Returns false and keeps nothing when no frame of this engine is in flight: the caller runs
 * `run` itself. `run` must not throw.
 */
export function afterFrame(engine: object, run: () => void): boolean {
  const slot = slots.get(engine);
  if (slot === undefined || slot.open === 0) return false;
  slot.after.push(run);
  return true;
}

/**
 * A frame of `engine` that {@link enterFrame} started ends. `entered` is its answer. The scope
 * current before the first open frame comes back when the last one ends: frames of two engines
 * overlap across awaits, and the current scope is shared by the whole process. The calls of
 * {@link afterFrame} run last.
 */
export function leaveFrame(engine: object, entered: boolean): void {
  if (entered && --framesOpen === 0) {
    _setCurrentScope(outsideFrames);
    outsideFrames = null;
  }
  const slot = slots.get(engine);
  if (slot === undefined || slot.open === 0 || --slot.open > 0 || slot.after.length === 0) return;
  for (const run of slot.after.splice(0)) run();
}
