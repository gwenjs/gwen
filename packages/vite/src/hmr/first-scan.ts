/** @file A file saved during the first scan of vite's watcher gives it no event (#2246). */
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createFilter, type ViteDevServer } from "vite";

export const INTERVAL = 50;
/** The stop when the watcher never holds it all: 1 s with no change and nothing more held. */
export const STALL = 20;

/** Files (`flat`: with save time) and folders (`null`) of `dir`; `null` if unreadable, not empty. */
function readFolder(dir: string, flat?: boolean): Map<string, number | null> | null {
  try {
    const entries = readdirSync(dir, { withFileTypes: true, recursive: !flat });
    return new Map(
      entries.map((entry): [string, number | null] => {
        const file = join(entry.parentPath, entry.name);
        if (entry.isDirectory()) return [file, null];
        return [file, flat ? (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) : 0];
      }),
    );
  } catch {
    return existsSync(dir) ? null : new Map();
  }
}

/** `undefined` for a file that is not there or cannot be read: nothing to tell. */
export function savedAt(file: string): number | undefined {
  try {
    return statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  } catch {
    return undefined;
  }
}

/** What the watcher excludes (`ignored`, editor swap files) is never held: never told. */
export function excludedBy(watcher: ViteDevServer["watcher"]): (file: string) => boolean {
  const { ignored = [], atomic } = watcher.options;
  const tests = [ignored, atomic ? "**/{*.sw[px],*~,*.subl*.tmp}" : []].flat().map((rule) => {
    if (typeof rule === "function") return rule;
    const globs = typeof rule === "string" ? [rule, `${rule}/**`] : rule;
    const kept = createFilter(null, globs, { resolve: false });
    return (file: string) => !kept(file);
  });
  return (file) => tests.some((test) => test(file));
}

/** Until the watcher holds a folder, sends on it the events it missed and gives it the rest. */
export function followFirstScan(
  server: Pick<ViteDevServer, "config" | "watcher">,
  spec: { dir: () => string | false; flat?: boolean },
): () => void {
  if (server.config.server.watch === null) return () => {};
  const { watcher } = server;
  const read = (dir: string | false) => (dir === false ? null : readFolder(dir, spec.flat));
  let folder = spec.dir();
  let before = read(folder);
  let missing: string[] | undefined;
  let stalled = 0;
  const excluded = excludedBy(watcher);
  // Held files seen saved at the last look: told now if the watcher is still silent.
  let doubted = new Set<string>();
  // A save that the watcher tells, or another follower on it, is not told again (#2309).
  const onChange = (file: string): void => {
    if (before?.has(file) === true) before.set(file, savedAt(file) ?? 0);
  };
  if (spec.flat === true) watcher.on("change", onChange);

  function compare(): boolean {
    // The restart that started this comparison moved the folder: the move tells nothing.
    if (spec.dir() !== folder) before = read((folder = spec.dir()));
    const now = read(folder);
    if (folder === false || now === null) return ++stalled < STALL;
    let changed = false;
    // Nothing to tell against a folder that could not be read before.
    const old = before ?? now;
    const watched = watcher.getWatched();
    const held = (path: string) => watched[dirname(path)]?.includes(basename(path)) === true;
    const asked = doubted;
    doubted = new Set();
    for (const file of new Set([...old.keys(), ...now.keys()])) {
      const [was, is] = [old.get(file), now.get(file)];
      if (was === is || was === null || is === null || excluded(file)) continue;
      // The watcher holds it and may be about to tell this save: look once more.
      if (was !== undefined && is !== undefined && held(file) && !asked.has(file)) {
        doubted.add(file);
        now.set(file, was);
        continue;
      }
      // A save of a file already given and still not held does not put off the stop.
      changed ||= was === undefined || is === undefined || !missing?.includes(file);
      watcher.emit(is === undefined ? "unlink" : was === undefined ? "add" : "change", file);
    }
    before = now;
    const last = missing?.length ?? Infinity;
    // A folder that is not there is not given: the watcher would watch its parent for it.
    missing = [folder, ...now.keys()].filter((path) => !held(path));
    watcher.add(missing.filter((path) => existsSync(path)));
    stalled = changed || missing.length < last ? 0 : stalled + 1;
    // Once more after all is held: a file saved just before its `fs.watch` gives no event.
    return (last + missing.length > 0 && stalled < STALL) || doubted.size > 0;
  }

  // A restart gives the server a new watcher: the new server compares for itself.
  function tick(): void {
    if (server.watcher === watcher && compare()) timer = setTimeout(tick, INTERVAL);
    else watcher.off("change", onChange);
  }
  let timer = setTimeout(tick, INTERVAL);
  return () => {
    clearTimeout(timer);
    watcher.off("change", onChange);
  };
}
