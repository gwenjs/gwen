/**
 * @file A `SaveStorage` on the browser's IndexedDB: one database, one object store, the slot is
 * the key.
 */
import type { SaveStorage } from "@gwenjs/schema";

const DATABASE = "gwen:save";
const STORE = "slots";

/** The browser's error, or an `AbortError` when it gives none (a script called `abort()`). */
function orAbort(error: DOMException | null): DOMException {
  return error ?? new DOMException("The IndexedDB transaction was aborted.", "AbortError");
}

/** Opens the database. `lost` runs when the connection can no longer be used. */
function openDatabase(lost: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(orAbort(request.error));
    request.onsuccess = () => {
      const database = request.result;
      // Never hold back another tab that deletes or upgrades the database.
      database.onversionchange = () => {
        database.close();
        lost();
      };
      // The browser closed it by itself: site data cleared, or a storage failure.
      database.onclose = lost;
      resolve(database);
    };
  });
}

/**
 * A `SaveStorage` that keeps its texts in the browser's IndexedDB.
 *
 * Making it opens nothing: the first call opens the database. Where `indexedDB` is missing
 * (Node, a server render), every call rejects with the platform's `ReferenceError`.
 * Every game of one web origin shares the database: give each game its own slot names.
 *
 * @example
 * ```ts
 * const storage = indexedDbStorage()
 * await storage.write('my-game', JSON.stringify({ level: 3 }))
 * ```
 */
export function indexedDbStorage(): SaveStorage {
  let connection: Promise<IDBDatabase> | undefined;

  function forget(): void {
    connection = undefined;
  }

  function connect(): Promise<IDBDatabase> {
    if (connection === undefined) {
      connection = openDatabase(forget);
      // A refused open is not kept: the next call tries again.
      connection.catch(forget);
    }
    return connection;
  }

  /** One request in its own transaction. Resolves once the transaction is complete. */
  async function transact(
    mode: IDBTransactionMode,
    ask: (slots: IDBObjectStore) => IDBRequest,
  ): Promise<unknown> {
    const database = await connect();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = ask(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(orAbort(transaction.error));
    });
  }

  return {
    async read(slot) {
      const text = await transact("readonly", (slots) => slots.get(slot));
      return typeof text === "string" ? text : undefined;
    },
    async write(slot, text) {
      await transact("readwrite", (slots) => slots.put(text, slot));
    },
    async remove(slot) {
      await transact("readwrite", (slots) => slots.delete(slot));
    },
  };
}
