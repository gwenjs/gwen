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

/** A store made by {@link defineStore}. Its name and the fields of `init()` are its identity. */
export interface StoreDefinition<State extends object> {
  readonly storeName: string;
  readonly scope: StoreScope;
  readonly init: () => State;
  /** Give the current state the values of a new `init()`, in place. Throws as {@link useStore}. */
  reset(): void;
  /** @internal What {@link useStore} returns. */
  read(): State;
}

const gameStates = createEngineLocal(() => new Map<string, object>());
const sceneStates = new WeakMap<IGwenScope, Map<string, object>>();
/** The fields `init()` gave each state: a later write to the state does not move them. */
const initFields = new WeakMap<object, string>();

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

const kindOf = (value: unknown): string =>
  value === null ? "null" : Array.isArray(value) ? "array" : typeof value;

const fieldsOf = (value: object): string =>
  String([kindOf(value), ...Object.entries(value).map(([k, v]) => `${k}:${kindOf(v)}`)].sort());

/** Whether `existing` was made with the own keys and kinds of value that `fresh` has. */
function sameFields<State extends object>(existing: object, fresh: State): existing is State {
  return initFields.get(existing) === fieldsOf(fresh);
}

/**
 * The state of `store`, made by `init()` at the first call. A plain object: read and write it.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` for a `game` store with no engine,
 * `CORE:OUTSIDE_SCENE_CONTEXT` for a `scene` store that no scene owns.
 */
export function useStore<State extends object>(store: StoreDefinition<State>): State {
  return store.read();
}

function restore<State extends object>(state: State, fresh: State): void {
  for (const key in state) {
    if (!Object.prototype.hasOwnProperty.call(fresh, key)) delete state[key];
  }
  if (Array.isArray(state) && Array.isArray(fresh)) state.length = fresh.length;
  Object.assign(state, fresh);
}

/**
 * Define a named state. `init` returns a new object each call. Two definitions with the same name,
 * scope and fields read the same state.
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
  const scope = options?.scope ?? "game";
  // Keyed by the names of one engine or scene: it goes when they do.
  const own = new WeakMap<Map<string, object>, State>();
  const read = (): State => {
    const states = statesOf(scope);
    let state = own.get(states);
    if (state !== undefined) return state;
    const fresh = init();
    const key = JSON.stringify([name, fieldsOf(fresh)]); // other fields never take this place
    const existing = states.get(key);
    state = existing !== undefined && sameFields(existing, fresh) ? existing : fresh;
    initFields.set(state, fieldsOf(fresh));
    own.set(states, state);
    states.set(key, state);
    return state;
  };
  return { storeName: name, scope, init, read, reset: () => restore(read(), init()) };
}
