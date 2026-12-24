/** @file `useSave`: the stores of a game, written to the `saveStorage` service. */

import { GwenError } from "@gwenjs/schema";
import { useEngine } from "../../engine/engine-local.js";
import { CoreErrorCodes } from "../../errors.generated.js";
import type { StoreDefinition } from "./index.js";

export interface SaveOptions {
  readonly slot: string;
  /** A positive integer, written with the stores. */
  readonly version: number;
  readonly stores: readonly StoreDefinition<object>[];
}

/** Its methods reject when no plugin provides `saveStorage`, or when the storage rejects. */
export interface Save {
  write(): Promise<void>;
  exists(): Promise<boolean>;
  clear(): Promise<void>;
}

function assertOptions({ version, stores }: SaveOptions): void {
  const names = new Set(stores.map((store) => store.storeName));
  if (Number.isInteger(version) && version > 0 && names.size === stores.length) return;
  throw new GwenError(
    CoreErrorCodes.INVALID_CONFIG,
    "`version` must be a positive integer, and each of `stores` must have its own name.",
    { composable: "useSave" },
  );
}

/**
 * Write `stores` to one slot, as the JSON `{"version":n,"stores":{name:state}}`. Call it where
 * {@link useStore} runs: it takes the states there, and its methods need no context. `write()`
 * saves the state as it is at the call.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` with no engine,
 * `CORE:OUTSIDE_SCENE_CONTEXT` for a `scene` store that no scene owns.
 * @throws {GwenError} `CORE:INVALID_CONFIG`, in dev, for a `version` that is not a positive integer
 * or for two stores of one name.
 *
 * @example
 * ```ts
 * const save = useSave({ slot: "main", version: 1, stores: [Run] });
 * await save.write();
 * ```
 */
export function useSave(options: SaveOptions): Save {
  const engine = useEngine("useSave");
  if (__GWEN_DEV__) assertOptions(options);
  const { slot, version } = options;
  const taken = options.stores.map((store) => [store.storeName, store.read()] as const);
  const storage = () => engine.inject("saveStorage");
  return {
    async write() {
      const stores = Object.fromEntries(taken);
      await storage().write(slot, JSON.stringify({ version, stores }));
    },
    exists: async () => (await storage().read(slot)) !== undefined,
    clear: async () => storage().remove(slot),
  };
}
