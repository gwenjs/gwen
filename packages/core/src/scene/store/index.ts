/** @file `defineStore` and `useStore`: named state kept per engine, or per scene instance. */

import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";
import { GwenContextError, GwenContextErrorCodes } from "../../engine/context";
import { createEngineLocal, useEngine } from "../../engine/engine-local.js";

/** `game`: one state per engine. `scene`: one per instance of the scene that owns the caller. */
export type StoreScope = "game" | "scene";

/** What can be saved: primitives, arrays and plain objects. Anything else is `never`. */
export type Savable<T> = T extends string | number | boolean | null
  ? T
  : T extends undefined | symbol | bigint | ((...args: never[]) => unknown)
    ? never
    : { [K in keyof T]: Savable<T[K]> };

/** A store made by {@link defineStore}. Its name is its identity. */
export interface StoreDefinition<State extends object> {
  readonly storeName: string;
  readonly scope: StoreScope;
  readonly init: () => State;
  /**
   * Give the state of the current engine or scene the values of a new `init()`. The object stays
   * the same, its nested objects and arrays are the new ones.
   *
   * @throws {GwenContextError} As {@link useStore}.
   */
  reset(): void;
}

const gameStates = createEngineLocal(() => new Map<string, object>());
const sceneStates = new WeakMap<IGwenScope, Map<string, object>>();

function statesOf(scope: StoreScope): Map<string, object> {
  if (scope === "game") return gameStates.get(useEngine("useStore"));
  const current = getCurrentScope();
  const scene = current?.meta.type === "scene" ? current : current?.owner;
  if (!scene) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SCENE_CONTEXT, "useStore", {
      hint: __GWEN_DEV__
        ? 'Define the store with scope: "game" to read it outside a scene.'
        : undefined,
    });
  }
  let states = sceneStates.get(scene);
  if (states === undefined) sceneStates.set(scene, (states = new Map()));
  return states;
}

/**
 * The state of `store`, made by `init()` at the first call. A plain object: read and write it.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` for a `game` store with no engine,
 * `CORE:OUTSIDE_SCENE_CONTEXT` for a `scene` store that no scene owns.
 */
export function useStore<State extends object>(store: StoreDefinition<State>): State {
  const states = statesOf(store.scope);
  let state = states.get(store.storeName);
  if (state === undefined) states.set(store.storeName, (state = store.init()));
  return state as State; // boundary: states are keyed by name, and one name stands for one shape
}

function restore<State extends object>(state: State, fresh: State): void {
  for (const key in state) {
    if (!Object.prototype.hasOwnProperty.call(fresh, key)) delete state[key];
  }
  if (Array.isArray(state) && Array.isArray(fresh)) state.length = fresh.length;
  Object.assign(state, fresh);
}

/**
 * Define a named state. `init` returns a new object each call. Two definitions with the same name
 * and scope read the same state.
 *
 * @example
 * ```ts
 * export const Run = defineStore("run", () => ({ score: 0, coins: 0 }));
 * ```
 */
export function defineStore<State extends object & { [K in keyof State]: Savable<State[K]> }>(
  name: string,
  init: () => State,
  options?: { readonly scope?: StoreScope },
): StoreDefinition<State> {
  const store: StoreDefinition<State> = {
    storeName: name,
    scope: options?.scope ?? "game",
    init,
    reset: () => restore(useStore(store), init()),
  };
  return store;
}
