/**
 * @file The contract of a store of texts by slot, for saved games.
 */

/**
 * Keeps one text per slot. A runtime plugin provides it as the `saveStorage` service.
 *
 * Calls take effect in the order they are made, without awaiting the one before.
 */
export interface SaveStorage {
  /** The text of `slot`, or `undefined` when nothing is in it. */
  read(slot: string): Promise<string | undefined>;
  /** All or nothing: a write that fails or is cut leaves the last text. */
  write(slot: string, text: string): Promise<void>;
  /** Empties `slot`. */
  remove(slot: string): Promise<void>;
}
