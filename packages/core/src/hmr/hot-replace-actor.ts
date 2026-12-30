import type { ActorDefinition } from "../actor/runtime/types.js";
import type { EntityId } from "../engine/engine-api.js";
import type { GwenPlugin } from "../engine/engine-types.js";
import { CoreErrorCodes } from "../errors.generated.js";
import { isolateTarget } from "../context/error-isolation.js";
import { popEngine, pushEngine } from "../engine/engine-local.js";
import { isLive, settle } from "./frame.js";
import { actorControlOf, actorOwnerOf } from "./actor-installs.js";
import type { HotActorControl, RespawnResult } from "../actor/runtime/dev-seam.js";
import type { GwenHotReport } from "./types.js";

import type { GwenEngineHooksFacet } from "../engine/types/engine.js";
type EngineParts9 = GwenEngineHooksFacet;

function applied(name: string, count: number, failed = 0): GwenHotReport {
  return { status: "applied", kind: "actor", name, count, ...(failed > 0 ? { failed } : {}) };
}

interface Lost {
  /** Compared by identity only. */
  readonly engine: object;
  readonly id: EntityId;
}

/** The instances a factory failed to rebuild, in the swap that put it in place. */
const lostBy = new WeakMap<object, readonly Lost[]>();

/** What a swap already made reports: the instances that run `factory` now, and those it lost. */
function running<Props, PublicAPI>(
  name: string,
  control: HotActorControl<Props, PublicAPI>,
  factory: object,
): GwenHotReport {
  const lost = lostBy.get(factory) ?? [];
  let count = 0;
  for (const engine of control.engines()) {
    for (const id of control.ids(engine)) {
      if (!lost.some((each) => each.engine === engine && each.id === id)) count++;
    }
  }
  return applied(name, count, lost.length);
}

/** Isolate the instance whose factory or `onStart` threw and publish `CORE:PLUGIN_RUNTIME_ERROR`. */
export function reportRespawnFailure(
  engine: EngineParts9,
  name: string,
  result: Extract<RespawnResult, { readonly ok: false }>,
): void {
  isolateTarget(engine, result.target);
  const detail = result.error instanceof Error ? result.error.message : String(result.error);
  engine.errors.emit({
    level: "error",
    code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
    message: `[${name}] factory or onStart threw: ${detail}`,
    source: name,
    error: result.error,
    target: result.target,
    context: { phase: "setup" },
  });
}

/** The control a definition is linked to, or `control` itself. */
export function rootOf<Props, PublicAPI>(
  control: HotActorControl<Props, PublicAPI>,
): HotActorControl<Props, PublicAPI> {
  return control.root === undefined ? control : rootOf(control.root);
}

/** True when the two definitions are one actor: the same one, or linked by a swap. */
export function sameActor<Props, PublicAPI>(
  a: ActorDefinition<Props, PublicAPI>,
  b: ActorDefinition<Props, PublicAPI>,
): boolean {
  const first = actorControlOf(a);
  const second = actorControlOf(b);
  if (first === undefined || second === undefined) return a === b;
  return rootOf(first) === rootOf(second);
}

/**
 * Where `next` stands to `held`, another definition of its name, by their files. `moved`: the file
 * of `held` no longer defines the name, so `next` is its new code. `second`: it still does.
 * Undefined: one file, or one the build did not tell.
 */
export function fileClaim<Props, PublicAPI>(
  held: ActorDefinition<Props, PublicAPI>,
  next: ActorDefinition<Props, PublicAPI>,
): "moved" | "second" | undefined {
  const from = held.__actorFile__;
  const to = next.__actorFile__;
  if (from === undefined || to === undefined || from === to) return undefined;
  return held.__actorGone__?.() === true ? "moved" : "second";
}

/** Make `guest` and `host` share the plugin of `host`: they spawn, list and despawn through it. */
function link<Props, PublicAPI>(
  host: HotActorControl<Props, PublicAPI>,
  guest: HotActorControl<Props, PublicAPI>,
): void {
  if (guest === host) return;
  guest.root = host;
  guest.rehome(host);
  // `_deps` and pools kept the guest's plugin object: its install is the install of the held one.
  guest.own.plugin.setup = (engine) => rootOf(guest).own.plugin.setup(engine);
  const plugin = { configurable: true, get: () => rootOf(guest).own.plugin };
  Object.defineProperty(guest.definition, "plugin", plugin);
  Object.defineProperty(guest.definition, "_plugin", plugin);
  Object.defineProperty(guest.definition, "_instances", {
    configurable: true,
    get: () => rootOf(guest).own.instances,
  });
  // The file of a linked definition is the file of the code that runs.
  for (const key of ["__actorFile__", "__actorGone__"] as const) {
    const get = () => rootOf(guest).definition[key];
    Object.defineProperty(guest.definition, key, { configurable: true, get });
  }
  for (const definition of [host.definition, guest.definition]) {
    Object.defineProperty(definition, "_prefab", {
      configurable: true,
      get: () => rootOf(guest).body().prefab,
    });
  }
}

/** Link `from`, `to` and their roots under `host`, which takes the dependencies `to` names. */
function adopt<Props, PublicAPI>(
  host: HotActorControl<Props, PublicAPI>,
  from: HotActorControl<Props, PublicAPI>,
  to: HotActorControl<Props, PublicAPI>,
): void {
  // Read before the link: a linked definition reads those of its root.
  const { __actorFile__, __actorGone__ } = to.definition;
  link(host, rootOf(from));
  link(host, rootOf(to));
  link(host, to);
  const { _deps } = to.own.plugin;
  if (_deps !== undefined) host.own.plugin._deps = _deps;
  else delete host.own.plugin._deps;
  Object.assign(host.definition, { __actorFile__, __actorGone__ });
}

/** True while an engine runs an actor this control made. */
function hasLive<Props, PublicAPI>(control: HotActorControl<Props, PublicAPI>): boolean {
  return control.engines().some((engine) => control.ids(engine).length > 0);
}

/**
 * `next` is the saved code of `held`: both spawn its actors from now on. Live ones stay.
 * Another engine of the page may run `next` already: the side with live actors keeps its plugin,
 * and the engines of the other side get that plugin installed.
 *
 * @returns false, with nothing linked, when both sides have live actors.
 */
export function takeActor<Props, PublicAPI>(
  held: ActorDefinition<Props, PublicAPI>,
  next: ActorDefinition<Props, PublicAPI>,
): boolean {
  const from = actorControlOf(held);
  const to = actorControlOf(next);
  if (from === undefined || to === undefined) return false;
  let host = rootOf(from);
  let guest = rootOf(to);
  if (hasLive(guest)) [host, guest] = [guest, host];
  if (hasLive(guest)) return false;
  adopt(host, from, to);
  host.retarget(to.body());
  for (const engine of guest.engines()) {
    const previous = pushEngine(engine);
    try {
      host.own.plugin.setup(engine);
    } finally {
      popEngine(engine, previous);
    }
  }
  host.notify();
  return true;
}

/** Swap the dependencies of `held` that `saved` names with a new definition, by name. */
function swapDeps(held: GwenPlugin[], saved: GwenPlugin[]): Promise<GwenHotReport>[] {
  return saved.flatMap((dep) => {
    const old = held.find((each) => each.name === dep.name);
    const from = old === undefined ? undefined : actorOwnerOf(old);
    const to = actorOwnerOf(dep);
    if (from === undefined || to === undefined || sameActor(from, to)) return [];
    // A second actor is not taken over: the `use()` of it is refused.
    if (fileClaim(from, to) === "second") return [];
    return [hotReplaceActor(from, to)];
  });
}

/**
 * Respawn every live instance of an actor with a new factory, in place.
 *
 * Each instance keeps its entity id and its component values. In spawn order it despawns the
 * children it owns, runs the old `onDestroy` callbacks, drops its scope, adds the prefab
 * components the entity lacks (never removes or overwrites one), runs `next`'s factory with the
 * props the instance was spawned or last acquired with, then the new `onStart` callbacks. A
 * dormant pooled instance is rebuilt paused: no `onStart`, no `onReset`, and its dormancy flag
 * stays as it was. Afterwards `prev` and `next` both use the plugin the engines hold, so `spawn`,
 * `useActor` and `spawnOnce` on either one build `next`'s actors, also when nothing installed the
 * actor yet. A dependency `next` names with a new definition is swapped too. Closure state is not kept.
 * A swap asked during a frame applies after that frame. A swap already made, here or as a dependency,
 * respawns nothing: it applies with the live instances that run `next` now, and the failures of the
 * swap that respawned them. The failures and the reload of a dependency are reported by this call.
 *
 * A factory or onStart that throws leaves that instance isolated and without handlers, emits
 * `CORE:PLUGIN_RUNTIME_ERROR` with its target and counts in `failed`; the others continue. An
 * `onCleanup` that throws, in the old instance or in the scope a failed factory leaves, does not
 * stop the swap and does not replace that factory error: it is emitted once with the hook
 * `hot-replace`, without a target. Another
 * actor name, an actor nothing installed and a production build apply with count 0.
 *
 * @param prev - The definition `defineActor` returned before the edit.
 * @param next - The definition `defineActor` returned after the edit, with the same name.
 * @returns `applied` with the instances now running `next` and those that failed, or `reload` when
 *   an engine is not `idle` or `running`.
 * @internal
 */
export async function hotReplaceActor<Props, PublicAPI>(
  prev: ActorDefinition<Props, PublicAPI>,
  next: ActorDefinition<Props, PublicAPI>,
): Promise<GwenHotReport> {
  const name = prev.__actorName__;
  const from = actorControlOf(prev);
  const to = actorControlOf(next);
  if (from === undefined || to === undefined || next.__actorName__ !== name) {
    return applied(name, 0);
  }
  const root = rootOf(from);
  const tail = rootOf(to);
  // Swapped already, by the save of a parent: its instances run `next`.
  const current = root.body();
  const wanted = to.body();
  const same = current.factory === wanted.factory && current.prefab === wanted.prefab;
  if (root === tail && same) return running(name, root, wanted.factory);
  // The side an engine holds stays: its plugin is the installed one.
  const host = root.engines().length === 0 && tail.engines().length > 0 ? tail : root;
  const engines = host.engines();
  const reload = (): GwenHotReport => ({
    status: "reload",
    kind: "actor",
    name,
    reason: "engine-not-running",
  });
  if (!engines.every(isLive)) return reload();
  // Linked before any wait, also with nothing installed: a `use` meanwhile gets the held plugin.
  const held = host.own.plugin._deps ?? [];
  adopt(host, from, to);
  // After the link: an actor that is its own dependency is one actor already, not a new pair.
  const deps = swapDeps(held, to.own.plugin._deps ?? []);
  if (engines.length === 0) host.retarget(to.body());

  let count = 0;
  const lost: Lost[] = [];
  for (const engine of engines) {
    // A stop can land while the frame ends.
    if (!(await settle(engine))) return reload();
    host.retarget(to.body());
    for (const id of host.ids(engine)) {
      const result = host.respawn(engine, id);
      if (result.ok) {
        count++;
        continue;
      }
      lost.push({ engine, id });
      reportRespawnFailure(engine, name, result);
    }
  }
  lostBy.set(to.body().factory, lost);
  // A `useActor` handle cached the methods of the old public API: it reads the new one now.
  for (const control of new Set([from, to, host])) control.notify();
  let failed = lost.length;
  for (const report of await Promise.all(deps)) {
    if (report.status === "reload") return report;
    failed += report.failed ?? 0;
  }
  return applied(name, count, failed);
}
