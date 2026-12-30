/**
 * @file Seam between `defineActor`, `defineLayout`, `useActor`, `useLayout` and the dev layer.
 *
 * Holds the keys these functions store on a definition and the shape of the swap control and the
 * layout record they build. They call {@link actorDev} from `if (__GWEN_DEV__)` branches only.
 * The default does nothing. The dev layer fills the slot with `fillActorDev` when `installDev`
 * runs.
 *
 * @module
 */

import type { GwenErrorTarget } from "@gwenjs/schema";
import type { EntityId } from "../../engine/engine-api.js";
import type { ScopeEngine } from "../../context/scope.js";
import type { ComponentDef } from "../../system/runtime/define-system.js";
import type {
  ActorDefinition,
  ActorPlugin,
  LayoutDefinition,
  PlaceHandle,
  PrefabDefinition,
} from "./types.js";

/** Key of the {@link HotActorControl} on a definition `defineActor` returned. */
export const HOT_ACTOR: unique symbol = Symbol("gwen.hot.actor");

/** Key of the actor definition on the plugin `defineActor` produced. */
export const HOT_ACTOR_OWNER: unique symbol = Symbol("gwen.hot.actor-owner");

/** Key of the {@link LayoutRecord} on a layout definition. */
export const HOT_LAYOUT: unique symbol = Symbol("gwen.hot.layout");

/** What the installed plugin runs for a new instance and for a swapped one. */
export interface ActorBody<Props, PublicAPI> {
  readonly factory: ((props: Props) => PublicAPI) | (() => PublicAPI);
  readonly prefab: PrefabDefinition<readonly ComponentDef[]>;
}

/** Outcome of respawning one instance. A throw is returned, not thrown. */
export type RespawnResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: unknown; readonly target: GwenErrorTarget };

/** What a `defineActor` closure lets a swap do. It acts on state nobody else sees. */
export interface HotActorControl<Props, PublicAPI> {
  readonly definition: ActorDefinition<Props, PublicAPI>;
  /** The plugin and instances this closure made. `definition` reads those of its root. */
  readonly own: {
    readonly plugin: ActorPlugin<Props>;
    readonly instances: ActorDefinition<Props, PublicAPI>["_instances"];
  };
  /** Control this one was linked to, whose plugin the engines hold. Unset on that one. */
  root: HotActorControl<Props, PublicAPI> | undefined;
  /** Engines the plugin is installed on. */
  engines(): readonly ScopeEngine[];
  /** Entity ids of the live instances of one engine, in spawn order. */
  ids(engine: ScopeEngine): readonly EntityId[];
  /** The body this closure was defined with. */
  body(): ActorBody<Props, PublicAPI>;
  /** Run `body` from now on, for new instances. */
  retarget(body: ActorBody<Props, PublicAPI>): void;
  /** Run the current body again on one live instance, keeping its entity. */
  respawn(engine: ScopeEngine, id: EntityId): RespawnResult;
  /** Retire one live instance now. The returned function builds it again. */
  retire(engine: ScopeEngine, id: EntityId): () => RespawnResult;
  /** Call `drop` after each swap of this definition. Returns the unsubscribe function. */
  listen(drop: () => void): () => void;
  /** Call every listener. */
  notify(): void;
  /** Move listeners onto `target`. A later unsubscribe still removes them. */
  rehome(target: HotActorControl<Props, PublicAPI>): void;
  /** Take the listeners of `cell` into this control. */
  absorb(cell: { set: Set<() => void> }): void;
}

/** What a hot reload did with one handle. `skipped`: nothing had loaded it. */
export type LayoutReload = "loaded" | "failed" | "skipped";

/** One `useLayout` handle of one engine. */
export interface LayoutInstall {
  readonly engine: ScopeEngine;
  /**
   * Dispose the handle and load it again with the factory its definition holds now. A handle
   * whose last reload failed is loaded again, unless it was disposed since.
   */
  reload(): Promise<LayoutReload>;
}

/** Every handle made from one layout, and the definition whose factory those handles read. */
export interface LayoutRecord<Refs extends Record<string, PlaceHandle<unknown>>> {
  readonly root: LayoutDefinition<Refs>;
  readonly installs: Set<LayoutInstall>;
  readonly engines: Set<ScopeEngine>;
}

/** Give a new layout definition its record. */
export function createLayoutRecord<Refs extends Record<string, PlaceHandle<unknown>>>(
  root: LayoutDefinition<Refs>,
): LayoutRecord<Refs> {
  return { root, installs: new Set(), engines: new Set() };
}

/** What the actor layer asks of the dev side. */
export interface ActorDev {
  /**
   * Make a `useActor` handle forget the public API methods it cached when `definition` is
   * swapped. The engine drops the listener when it stops.
   */
  trackActorHandle<Props, PublicAPI>(
    definition: ActorDefinition<Props, PublicAPI>,
    engine: ScopeEngine,
    drop: () => void,
  ): void;
  /** Record a layout handle on its layout. The engine drops it when it stops. */
  trackLayout<Refs extends Record<string, PlaceHandle<unknown>>>(
    definition: LayoutDefinition<Refs>,
    engine: ScopeEngine,
    install: Omit<LayoutInstall, "engine">,
  ): void;
}

const idle: ActorDev = {
  trackActorHandle: () => {},
  trackLayout: () => {},
};

let current: ActorDev = idle;

/** The dev side now in place. */
export function actorDev(): ActorDev {
  return current;
}

/** Put the dev side in place. `installDev` calls it. */
export function fillActorDev(next: ActorDev): void {
  current = next;
}
