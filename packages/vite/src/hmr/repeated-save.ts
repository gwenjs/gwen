/**
 * @file A save that FSEvents tells twice is heard once (#2318). `writeFileSync` empties the file,
 * then writes it: macOS can tell the two steps apart, both with the state of the written file.
 */
import { statSync } from "node:fs";
import type { ViteDevServer } from "vite";

/** macOS puts about 100 ms between the two. */
const WINDOW = 300;

interface Note {
  readonly state: string;
  /** Removes the note `WINDOW` after it was made. */
  readonly expiry: ReturnType<typeof setTimeout>;
}

interface Held {
  readonly file: string;
  pass(): void;
}

/** `undefined` for a file that is not there or cannot be read: its `change` passes. */
function stateOf(file: string): string | undefined {
  try {
    const stat = statSync(file, { bigint: true, throwIfNoEntry: false });
    return stat && `${stat.mtimeNs} ${stat.ctimeNs} ${stat.size} ${stat.ino}`;
  } catch {
    return undefined;
  }
}

/**
 * Wraps `emit` of the watcher. A `change` of a file whose state did not move is held: chokidar
 * sends `all` of that file straight after its own, and both are dropped. A plugin sends no `all`:
 * its `change` passes, before the next event or after a microtask. Ends when the watcher closes.
 */
export function dropRepeatedSaves(server: Pick<ViteDevServer, "watcher">): void {
  const { watcher } = server;
  // Only FSEvents tells one write in two events.
  if (watcher.options.useFsEvents !== true) return;
  const { emit, close } = watcher;
  const notes = new Map<string, Note>();
  let held: Held | undefined;
  let closed = false;

  function forget(file: string): void {
    clearTimeout(notes.get(file)?.expiry);
    notes.delete(file);
  }

  /** Notes the state of `file`: `true` if it is the one of its note, still there. */
  function repeated(file: string): boolean {
    const state = stateOf(file);
    const last = notes.get(file)?.state;
    forget(file);
    if (state === undefined) return false;
    // `unref`: a note never keeps the process alive.
    const expiry = setTimeout(() => notes.delete(file), WINDOW).unref();
    notes.set(file, { state, expiry });
    return last === state;
  }

  function filtered(event: string | symbol, ...args: unknown[]): boolean {
    const pass = (): boolean => emit.call(watcher, event, ...args);
    if (closed) return pass();
    const waiting = held;
    if (waiting !== undefined) {
      held = undefined;
      if (event === "all" && args[0] === "change" && args[1] === waiting.file) return true;
      waiting.pass();
      // A listener of the held one may have sent a `change` that is held now.
      return filtered(event, ...args);
    }
    const [file] = args;
    if (typeof file !== "string") return pass();
    if (event === "unlink") forget(file);
    if (event !== "change" || !repeated(file)) return pass();
    const mine: Held = { file, pass };
    held = mine;
    queueMicrotask(() => {
      if (held !== mine) return;
      held = undefined;
      pass();
    });
    return true;
  }

  watcher.emit = filtered;
  // A close of the server and a restart both close the watcher: a restart calls no `server.close`.
  watcher.close = () => {
    closed = true;
    held = undefined;
    for (const file of notes.keys()) forget(file);
    // Another wrap put over this one stays.
    if (watcher.emit === filtered) watcher.emit = emit;
    return close.call(watcher);
  };
}
