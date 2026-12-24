/**
 * @file `useSave`: the stores of a game, written to the `saveStorage` service, or to the browser's
 * `saveStorage:default`, and read back.
 */

import { GwenError, type IGwenLogger } from "@gwenjs/schema";
import { useEngine } from "../../engine/engine-local.js";
import { CoreErrorCodes } from "../../errors.generated.js";
import type { StoreDefinition } from "./index.js";
import { readSaveText, toSaveText } from "./save-text.js";
import { isRecord, kindOf, restore } from "./state.js";

export interface SaveOptions {
  readonly slot: string;
  /** A positive integer, written with the stores. */
  readonly version: number;
  readonly stores: readonly StoreDefinition<object>[];
  /** `load()` runs it on a save below `version`: saved data by store name in, data to load out. */
  migrate?(version: number, data: Readonly<Record<string, unknown>>): Record<string, unknown>;
}

/** What `load()` did. The stores are filled only when `ok`. */
export type LoadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "empty" | "corrupt" | "newer" };

/**
 * Its methods reject when there is no `saveStorage` and no default one (no `indexedDB`), or when
 * the storage rejects.
 */
export interface Save {
  write(): Promise<void>;
  /** Fill the stores from the slot, all of them or none. Bad data is a result, not a rejection. */
  load(): Promise<LoadResult>;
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

type Taken = readonly (readonly [StoreDefinition<object>, object])[];
type Data = Record<string, unknown>;

/** Whether `value` has the kind of `fresh`, and each of its fields too. `null` fits a field. */
function fits(value: unknown, fresh: object): value is object {
  if (kindOf(value) !== kindOf(fresh)) return false;
  if (!isRecord(value)) return true; // An array store takes any elements.
  const given = new Map(Object.entries(fresh));
  return Object.entries(value).every(([field, saved]) => {
    if (!given.has(field)) return true;
    const kinds = [kindOf(saved), kindOf(given.get(field))];
    return kinds[0] === kinds[1] || kinds.includes("null");
  });
}

/** Check each store of `data`, then fill them all. False leaves them as they are. */
function fill(taken: Taken, data: Data): boolean {
  const saved = new Map(Object.entries(data));
  const next: (readonly [object, object])[] = [];
  for (const [store, state] of taken) {
    const fresh = store.init();
    const value = saved.get(store.storeName);
    if (value === undefined) next.push([state, fresh]);
    else if (!fits(value, fresh)) return false;
    else next.push([state, Array.isArray(value) ? value : { ...fresh, ...value }]);
  }
  for (const [state, values] of next) restore(state, values);
  return true;
}

/** What `migrate` makes of `data`, or `undefined` when it throws or returns no plain object. */
function migrated(logger: IGwenLogger, options: SaveOptions, version: number, data: Data) {
  if (options.migrate === undefined) return data;
  try {
    const next: unknown = options.migrate(version, data);
    // A promise, from an `async` migration, would restart every store.
    return isRecord(next) && Object.getPrototypeOf(next) === Object.prototype ? next : undefined;
  } catch (error) {
    if (__GWEN_DEV__) logger.error("[useSave] `migrate` threw.", { error });
    return undefined;
  }
}

/**
 * Write `stores` to one slot, as the JSON `{"version":n,"stores":{name:state}}`, and read them
 * back. Call it where {@link useStore} runs: it takes the states there, and its methods need no
 * context. `write()` saves them as they are at the call; `load()` fills them all or none, in place.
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
 * const result = await save.load();
 * ```
 */
export function useSave(options: SaveOptions): Save {
  const engine = useEngine("useSave");
  if (__GWEN_DEV__) assertOptions(options);
  const { slot, version } = options;
  const taken = options.stores.map((store) => [store, store.read()] as const);
  // Read at each call. With neither, `inject` names `saveStorage`: the service a game gives.
  const storage = () =>
    engine.tryInject("saveStorage") ??
    engine.tryInject("saveStorage:default") ??
    engine.inject("saveStorage");
  return {
    async write() {
      const stores = Object.fromEntries(taken.map(([store, state]) => [store.storeName, state]));
      await storage().write(slot, toSaveText(version, stores));
    },
    async load() {
      const text = await storage().read(slot);
      if (text === undefined) return { ok: false, reason: "empty" };
      const save = readSaveText(text);
      if (save === undefined) return { ok: false, reason: "corrupt" };
      if (save.version > version) return { ok: false, reason: "newer" };
      let data: Data | undefined = save.stores;
      if (save.version < version) data = migrated(engine.logger, options, save.version, data);
      return data && fill(taken, data) ? { ok: true } : { ok: false, reason: "corrupt" };
    },
    exists: async () => (await storage().read(slot)) !== undefined,
    clear: async () => storage().remove(slot),
  };
}
