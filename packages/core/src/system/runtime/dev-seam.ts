/**
 * @file Seam between `defineSystem` and the dev layer (hot swap, introspection, timing).
 *
 * Holds what a swap and the introspection read back from a `defineSystem` closure: the keys it
 * stores on a factory and a plugin, and the shape of the control it builds. `defineSystem` calls
 * {@link systemDev} from `if (__GWEN_DEV__)` branches only. The default does nothing. The dev
 * layer fills the slot with `fillSystemDev` when `installDev` runs.
 *
 * @module
 */

import type { GwenErrorTarget } from "@gwenjs/schema";
import type { GwenScope, ScopeEngine } from "../../context/scope.js";
import type { HookSlots, ScopedHookable } from "../../hooks/scoped-hookable.js";
import type { DiscoverablePlugin } from "./define-system.js";

/** Key of the {@link DefinitionRecord} on a `defineSystem` factory. */
export const HOT_RECORD: unique symbol = Symbol("gwen.hot.record");

/** Key of the {@link HotControl} on a plugin a `defineSystem` factory produced. */
export const HOT_CONTROL: unique symbol = Symbol("gwen.hot.control");

/** Key of the `defineSystem` factory on the plugin it produced and on the scene wrapper. */
export const HOT_FACTORY: unique symbol = Symbol("gwen.hot.factory");

/** What a swapped-out system instance leaves for its replacement. */
export interface RetiredSystem {
  /** Bus slots of the old scope, in registration order per hook name. */
  readonly slots: HookSlots;
  /**
   * True when the old scope was paused on its own, by `pause()`. A cover or a sleep of its scene
   * does not count: the replacement takes it from `owner`.
   */
  paused: boolean;
  /** Scope id of the old install. The replacement keeps it, so its timing record stays. */
  readonly id: string | undefined;
  /** The scene scope that owned the old install. The replacement's setup runs under it. */
  readonly owner: GwenScope | null;
}

/** Outcome of running a replacement's setup in place of the old body. */
export type RebuildResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: unknown; readonly target: GwenErrorTarget };

/** Hooks a `defineSystem` instance gives the swap. They act on closure state nobody else sees. */
export interface HotControl {
  /** Drop the old scope's hooks, cleanups and isolation entry, and return what to re-use. */
  retire(): RetiredSystem;
  /**
   * Run this instance's setup on the slots of `from`, under the active engine context.
   * A throw leaves the slots parked for the next swap and is returned, not thrown.
   */
  rebuild(from: RetiredSystem, root: HotControl): RebuildResult;
  /** Make the plugin the engine holds answer through `to` from now on. */
  redirect(to: DiscoverablePlugin): void;
}

/** One live (or failed) install of a `defineSystem` factory on one engine. */
export interface SystemInstall<Args extends unknown[]> {
  /** Scope id of the install, `system#<n>`. */
  readonly id: string;
  readonly engine: ScopeEngine;
  /** The arguments the install was built with. A swap builds the new body from them. */
  readonly args: Args;
  readonly control: HotControl;
  /** Control of the first plugin of the chain: the one the engine and the handle hold. */
  readonly root: HotControl;
  /** A new plugin from the factory this install came from, built with the same arguments. */
  again(): DiscoverablePlugin;
}

/** The installs of one `defineSystem` factory, and the setup a new one runs. */
export class DefinitionRecord<Args extends unknown[]> {
  /** One set for every version of the definition that a save linked. */
  installs = new Set<SystemInstall<Args>>();
  /** Shared by those versions: the setup saved last. */
  private shared: { setup: (...args: Args) => void };

  constructor(
    readonly name: string,
    private readonly setup: (...args: Args) => void,
  ) {
    this.shared = { setup };
  }

  get latest(): (...args: Args) => void {
    return this.shared.setup;
  }

  /**
   * `next` is the saved version of this definition: every version runs its setup from now on. A
   * version that comes back is the latest again.
   * @returns the installs `next` made before this call: they run it already.
   */
  saveAs(next: DefinitionRecord<Args>): ReadonlySet<SystemInstall<Args>> {
    const early = new Set(next.installs === this.installs ? [] : next.installs);
    for (const install of early) this.installs.add(install);
    next.installs = this.installs;
    this.shared.setup = next.setup;
    next.shared = this.shared;
    return early;
  }
}

/** What one engine knows of one installed system. `scope` supplies phases and pause. */
export interface SystemInstallInfo {
  /** Scope id. Phase lists hold this id. */
  readonly id: string;
  /** Display name passed to `defineSystem`. */
  readonly name: string;
  /** Live scope, or null when the install was recorded without one. */
  readonly scope: ScopedHookable | null;
  /** The swap record of this install. Undefined when the install was recorded without one. */
  readonly install?: SystemInstall<unknown[]>;
}

/** What `defineSystem` and `useService` ask of the dev side. */
export interface SystemDev {
  /** List the install on its engine and give its scope a timing record. */
  track(engine: ScopeEngine, info: SystemInstallInfo): void;
  /** Take system `id` off the list of its engine. */
  untrack(engine: ScopeEngine, id: string): void;
  /** Forget the timing record of system `id`. */
  dropTiming(engine: ScopeEngine, id: string): void;
  /** Record that the scope now running read service `key`. */
  noteServiceReader(key: string): void;
}

const idle: SystemDev = {
  track: () => {},
  untrack: () => {},
  dropTiming: () => {},
  noteServiceReader: () => {},
};

let current: SystemDev = idle;

/** The dev side now in place. */
export function systemDev(): SystemDev {
  return current;
}

/** Put the dev side in place. `installDev` calls it. */
export function fillSystemDev(next: SystemDev): void {
  current = next;
}
