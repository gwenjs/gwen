/**
 * @file A file the dev server read, saved before the watcher holds it, gives no event (#2309).
 * The save time is noted before the read, then compared until the watcher holds the file.
 */
import { statSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import type { ViteDevServer } from "vite";
import { excludedBy, INTERVAL, STALL } from "./first-scan.js";
import { listen } from "./server.js";

interface Note {
  /** The last save that was served or told. */
  mtime: number;
  held?: boolean;
  /** Held and saved: told at the next look if the watcher is still silent. */
  doubted?: boolean;
}

/** By environment: each server has its own, also the one a refused restart drops. */
const readers = new WeakMap<object, (id: string) => void>();

/** To call before the file of `id` is read, so no save hides between its time and its text. */
export function noteRead(environment: object, id: string): void {
  readers.get(environment)?.(id);
}

/** `undefined` for a file that is not there or cannot be read: nothing to tell. */
function savedAt(file: string): number | undefined {
  try {
    return statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  } catch {
    return undefined;
  }
}

/** Tells on the watcher, as a `change`, each save it missed of a file the server read. */
export function followEarlySaves(
  server: Pick<ViteDevServer, "config" | "watcher" | "environments">,
): () => void {
  if (server.config.server.watch === null) return () => {};
  const { watcher } = server;
  const excluded = excludedBy(watcher);
  const notes = new Map<string, Note>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stalled = 0;
  let closed = false;

  // Also hears our own `change`: whoever tells a save first, it is told once.
  const off = listen(server, ["change", "add"], (_event, file) => {
    const note = notes.get(file);
    if (note === undefined) return;
    note.mtime = savedAt(file) ?? note.mtime;
    note.doubted = false;
  });

  /** `true` when the watcher holds one more file. */
  function look(): boolean {
    let watched: Record<string, string[]> | undefined;
    let progress = false;
    for (const [file, note] of notes) {
      const before = note.held === true;
      note.held =
        before ||
        (watched ??= watcher.getWatched())[dirname(file)]?.includes(basename(file)) === true;
      progress ||= note.held && !before;
      const saved = savedAt(file);
      if (saved !== undefined && saved !== note.mtime) {
        if (note.held && note.doubted !== true) {
          note.doubted = true;
          continue;
        }
        watcher.emit("change", file);
      }
      // Once more after it is held: a file saved just before its `fs.watch` gives no event.
      if (before) notes.delete(file);
    }
    return progress;
  }

  function tick(): void {
    timer = undefined;
    // A restart gives the server a new watcher: the new server follows for itself.
    if (server.watcher !== watcher) return;
    stalled = look() ? 0 : stalled + 1;
    if (notes.size > 0 && stalled < STALL) timer = setTimeout(tick, INTERVAL);
  }

  function note(id: string): void {
    // A virtual module has no file.
    if (closed || id.includes("\0") || !isAbsolute(id)) return;
    const file = resolve(id.split("?")[0] ?? id);
    // A file noted before keeps its time: a later read does not show the page an older save.
    if (notes.has(file) || excluded(file)) return;
    const mtime = savedAt(file);
    if (mtime === undefined) return;
    notes.set(file, { mtime });
    stalled = 0;
    timer ??= setTimeout(tick, INTERVAL);
  }

  for (const environment of Object.values(server.environments)) readers.set(environment, note);
  return () => {
    closed = true;
    clearTimeout(timer);
    off();
  };
}
