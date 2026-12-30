/**
 * @file Seam between the engine layer and the dev layer (introspection, plugin hot swap, timing).
 *
 * The engine calls {@link engineDev} from `if (__GWEN_DEV__)` branches only. The default does
 * nothing. The dev layer fills the slot with `fillEngineDev` when `installDev` runs.
 *
 * @module
 */

import type {
  GwenEngineState,
  GwenIntrospection,
  GwenIntrospectionComponent,
  GwenIntrospectionHookCount,
  GwenRuntimeHooks,
  ServiceChangeReason,
} from "@gwenjs/schema";
import type { WasmBridgeImpl } from "../bridge/wasm-bridge.js";
import type { EngineEntities } from "./engine-entities.js";
import type { GwenPluginEngine } from "@gwenjs/schema";
import type { ScopeEngine } from "../context/scope.js";
import type { GwenPlugin } from "./engine-types.js";

/** What the engine hands the dev side once, when it builds its collaborators. */
export interface EngineDevHost {
  readonly engine: ScopeEngine;
  readonly bridge: WasmBridgeImpl;
  readonly entities: EngineEntities;
  /** Subscribe on the engine bus. The unsubscribe drops that listener. */
  readonly subscribe: <K extends "scene:enter" | "scene:leave">(
    name: K,
    fn: GwenRuntimeHooks[K],
  ) => () => void;
  readonly debug: boolean;
  /** Page cap already validated, or the default. */
  readonly maxPageSize: number;
  readonly state: () => GwenEngineState;
  readonly frameCount: () => number;
  readonly entityCount: () => number;
  readonly plugins: () => readonly GwenPlugin[];
  readonly isolated: (id: string) => boolean;
  readonly serviceKeys: () => readonly string[];
  readonly serviceOwner: (key: string) => string | null;
  readonly components: () => readonly GwenIntrospectionComponent[];
  readonly hooks: () => readonly GwenIntrospectionHookCount[];
  /** Run `undo` from `stop()`, under `label`. */
  readonly onStop: (label: string, undo: () => void) => void;
  /** Make the engine serve this as `"introspection"`. */
  readonly provide: (service: GwenIntrospection) => void;
  /** The installed plugin object, or undefined. */
  readonly named: (name: string) => GwenPlugin | undefined;
  /** Service keys the plugin `name` provided. */
  readonly ownedKeys: (name: string) => string[];
}

/**
 * What dev says of a `use()` whose name may be held. `same`: there is nothing to install.
 * `unsure`: a save may explain the two definitions. `other`: the engine's own rule applies.
 * A promise: a save replaced the holder, and `use()` returns it.
 */
export type NameClaim = "same" | "unsure" | "other" | Promise<void>;

/** What the engine asks of the dev side. */
export interface EngineDev {
  /** Start a frame pass. The next timed handler of every system starts from zero. */
  beginPass(engine: ScopeEngine, frame: number, on: boolean, now: () => number): void;
  /** Write the timing flag when the engine already has a meter. */
  setPassOn(engine: ScopeEngine, on: boolean): void;
  /** `createEngineLocal` stored (+1) or dropped (-1) a value for `engine`. */
  noteEngineLocal(engine: GwenPluginEngine, delta: 1 | -1): void;
  /** `hot-replace` while `owner` is being swapped, otherwise `reason`. */
  serviceReason(
    engine: ScopeEngine,
    owner: string | undefined,
    reason: ServiceChangeReason,
  ): ServiceChangeReason;
  /** Provide the introspection service and remember the plugin registry access. */
  attach(host: EngineDevHost): void;
  /** A `use(plugin)` on `engine`, whose name `held` may hold. */
  claimName(engine: ScopeEngine, held: GwenPlugin | undefined, plugin: GwenPlugin): NameClaim;
  /** A spawn of `plugin`, which `engine` did not install. */
  refuseSecond(engine: ScopeEngine, plugin: GwenPlugin): void;
}

const idle: EngineDev = {
  beginPass: () => {},
  setPassOn: () => {},
  noteEngineLocal: () => {},
  serviceReason: (_engine, _owner, reason) => reason,
  attach: () => {},
  claimName: () => "other",
  refuseSecond: () => {},
};

let current: EngineDev = idle;

/** The dev side now in place. */
export function engineDev(): EngineDev {
  return current;
}

/** Start a frame pass on the dev side. See {@link EngineDev.beginPass}. */
export function beginPass(
  engine: ScopeEngine,
  frame: number,
  on: boolean,
  now: () => number,
): void {
  current.beginPass(engine, frame, on, now);
}

/** Write the timing flag on the dev side. See {@link EngineDev.setPassOn}. */
export function setPassOn(engine: ScopeEngine, on: boolean): void {
  current.setPassOn(engine, on);
}

/** Put the dev side in place. `installDev` calls it. */
export function fillEngineDev(next: EngineDev): void {
  current = next;
}
