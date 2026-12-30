/**
 * @file Scene ownership of scopes, per engine.
 *
 * An engine whose scene runtime called {@link enableScopeOwnership} owns a frame slot: the scope
 * of the only awake scene, or null with none or several. A scope born on such an engine reads the
 * scene it was born under as `owner`. An engine that never enabled it has no slot: its scopes
 * read `owner` null. Nothing here is process-wide.
 */

import { _setCurrentScope, getCurrentScope } from "@gwenjs/kit";
import { GwenError } from "@gwenjs/schema";
import type { GwenFeatureName, IGwenScope } from "@gwenjs/schema";
import { CoreErrorCodes } from "../errors.generated.js";
import type { GwenScope } from "./scope.js";

/** The scene scope a frame runs under, and the scenes awake on one engine. */
interface FrameSlot {
  /** The scope of the only awake scene, or null with none or several. */
  scope: GwenScope | null;
  /** The scene scopes entered and not destroyed, in entry order. */
  readonly awake: GwenScope[];
  /** Called by {@link leaveFrame} at the end of every frame of the engine, or null. */
  after: (() => void) | null;
  /** Run in add order by {@link runStops} when the engine stops, before its `engine:stop` hook. */
  readonly stops: (() => void | Promise<void>)[];
}

const slots = new WeakMap<object, FrameSlot>();

/** Turn scene ownership on for `engine` (the real engine). A second call changes nothing. */
export function enableScopeOwnership(engine: object): void {
  if (!slots.has(engine)) slots.set(engine, { scope: null, awake: [], after: null, stops: [] });
}

/**
 * Set the function `engine` calls at the end of each of its frames, whether or not the frame set
 * a scope. Turns ownership on when it is off. One function per engine: a second call replaces it.
 * The caller makes it once, not per frame: the frame path allocates nothing for it.
 */
export function setAfterFrame(engine: object, after: () => void): void {
  enableScopeOwnership(engine);
  const slot = slots.get(engine);
  if (slot !== undefined) slot.after = after;
}

/**
 * Add `stop` to the functions `engine` runs when it stops, before its `engine:stop` hook. An add
 * never replaces: each function stays, in add order. Turns ownership on when it is off.
 */
export function addOnStop(engine: object, stop: () => void | Promise<void>): void {
  enableScopeOwnership(engine);
  slots.get(engine)?.stops.push(stop);
}

/**
 * Run the stop functions of `engine` in add order, each awaited, each once. One that throws or
 * rejects goes to `onError` and the next one still runs. Null when there is none: the caller then
 * awaits nothing, so an engine without scenes keeps its stop timing.
 */
export function runStops(engine: object, onError: (error: unknown) => void): Promise<void> | null {
  const stops = slots.get(engine)?.stops;
  return stops === undefined || stops.length === 0 ? null : drainStops(stops, onError);
}

async function drainStops(
  stops: (() => void | Promise<void>)[],
  onError: (error: unknown) => void,
): Promise<void> {
  while (stops.length > 0) {
    try {
      await stops.shift()?.();
    } catch (error) {
      onError(error);
    }
  }
}

/**
 * The real engines whose teardown has started. A stopped engine never starts again, so none
 * leaves it. A faulted one keeps the entities of the actors that end from then on.
 */
export const tornDown = new WeakSet<object>();

/**
 * By real engine, what ends the actors it still holds, set by the actor runtime. `engine.stop()`
 * runs it once every function of {@link runStops} ran: the actors of a scene left with it.
 */
export const actorEnds = new WeakMap<object, (only?: string) => void>();

/** Set the slot from the awake scenes: one scene is the slot, none or several leave it null. */
function refresh(slot: FrameSlot): void {
  slot.scope = slot.awake.length === 1 ? (slot.awake[0] ?? null) : null;
}

/** The scene scopes awake on `engine`, in entry order. Empty on an engine without ownership. */
export function awakeScenes(engine: object): readonly GwenScope[] {
  return slots.get(engine)?.awake ?? NONE_AWAKE;
}

const NONE_AWAKE: readonly GwenScope[] = [];

/**
 * How a pooled scope acquired now follows its scene. The scene runtime installs it when overlays
 * are built in; it stays null in a one-scene build, which carries no code for it.
 */
export const lateFollow: { adopt: ((scope: GwenScope | undefined) => void) | null } = {
  adopt: null,
};

/** `scene` is entered: it counts as awake. A no-op on an engine without ownership. */
export function wakeScene(engine: object, scene: GwenScope): void {
  const slot = slots.get(engine);
  if (slot === undefined || slot.awake.includes(scene)) return;
  slot.awake.push(scene);
  refresh(slot);
}

/** `scene` is destroyed: it no longer counts as awake. A no-op on an engine without ownership. */
export function unwakeScene(engine: object, scene: GwenScope): void {
  const slot = slots.get(engine);
  const at = slot?.awake.indexOf(scene) ?? -1;
  if (slot === undefined || at === -1) return;
  slot.awake.splice(at, 1);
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

/**
 * The build flag of scene navigation (undefined in tests and plain Node: on). `scene-flags` re-exports it.
 * It is read here too, so a build without `sceneNavigation` drops the halt cascade, the owner
 * tracking and the per-handler tracking from the scope and the hook bus.
 */
export const NAV: boolean = typeof __GWEN_SCENE_NAV__ !== "undefined" ? __GWEN_SCENE_NAV__ : true;

/**
 * The build flag of `keepAlive` (undefined in tests and plain Node: on). `scene-flags` re-exports it. It is
 * read here too, so a build without `keepAlive` drops the code of {@link sceneHandlers} from the scope.
 */
export const KEEPALIVE: boolean =
  typeof __GWEN_SCENE_KEEPALIVE__ !== "undefined" ? __GWEN_SCENE_KEEPALIVE__ : true;

/**
 * The error of a use of `feature` (`what`, from the public function `composable`) while its build
 * flag is off. The caller throws it, in dev and in prod. A dev build says how to turn the feature on.
 */
export function featureOff(feature: GwenFeatureName, what: string, composable: string): GwenError {
  return new GwenError(
    CoreErrorCodes.FEATURE_DISABLED,
    __GWEN_DEV__
      ? `${what} needs the build feature "${feature}", which is off in this build. Set features.${feature} = true in gwen.config.ts.`
      : `features.${feature} is off (${what})`,
    { composable },
  );
}

/** A hook handler as the hook bus calls it: up to four arguments. */
type Call = (a: unknown, b: unknown, c: unknown, d: unknown) => unknown;

/**
 * How a handler of a scope a scene owns is wrapped, given the real engine. The scene runtime sets it
 * when `keepAlive` is built in. Every handler runs under the frame slot, a scene's or not (a plugin,
 * a scene-less actor), so the wrapper is what tells the entities a scene's handler spawns from the rest.
 */
export const sceneHandlers: { wrap: ((scope: GwenScope, call: Call) => Call) | null } = {
  wrap: null,
};

/** The scope the frame of `engine` made current (the only awake scene), or null. */
export function frameSlotScope(engine: object): GwenScope | null {
  return slots.get(engine)?.scope ?? null;
}

/** Frames of any engine that set the current scope and have not ended. */
let framesOpen = 0;
/** The scope that was current when the first of those frames began. */
let outsideFrames: IGwenScope | null = null;

/**
 * A frame starts on `engine`: its slot scope becomes the current scope. Returns true when it did,
 * and the frame must then call {@link leaveFrame}. An engine without a slot scope changes nothing.
 */
export function enterFrame(engine: object): boolean {
  const scope = slots.get(engine)?.scope;
  if (scope === undefined || scope === null) return false;
  if (framesOpen++ === 0) outsideFrames = getCurrentScope();
  _setCurrentScope(scope);
  return true;
}

/**
 * A frame of `engine` ends. `entered` is what {@link enterFrame} answered. When it is true, the
 * scope current before the first open frame comes back when the last one ends: frames of two
 * engines overlap across awaits, and the current scope is shared by the whole process. Then the
 * after-frame function of `engine` runs, `entered` or not.
 */
export function leaveFrame(engine: object, entered: boolean): void {
  if (entered && --framesOpen === 0) {
    _setCurrentScope(outsideFrames);
    outsideFrames = null;
  }
  // Only the navigator sets an after-frame function: a build without it has nothing to call.
  if (NAV) slots.get(engine)?.after?.();
}

/** A hook handler of any arity. */
type Handler = (...args: unknown[]) => unknown;

/** The handler each real-step wrapper runs, to unwrap it when the clock changes. */
export const steps = new WeakMap<Handler, Handler>();

/** `inner` run with the real step in place of the held one. */
export function realStep(scope: GwenScope, inner: Handler): Handler {
  const real = () => inner(scope.engine.time.realDeltaTime);
  steps.set(real, inner);
  return real;
}
