/**
 * A throw while a file is read. At the first load no engine exists: a listener on `window` hears it.
 * After a save, Vite only logs it: the module is imported again for its rejection. Dev only.
 */
import { isRecord } from "./applied.js";
import { dropFileError, firstLoadFailed, showFileError } from "./page-errors.js";
import type { HotLike } from "./runtime.js";

type Swap = (next: Record<string, unknown>) => Promise<void>;

type Update = Record<string, unknown>;

/**
 * By file: the swap of a save that Vite could not read, and the last update that named the file.
 * It is read again at each update: what it lacks can be in another file.
 */
const unapplied = new Map<string, { readonly swap: Swap; readonly update?: Update }>();
/** By file: its last read. An earlier one that ends later says and applies nothing. */
const reads = new Map<string, object>();
/** By file: the reason the terminal printed, until the file is applied. */
const printed = new Map<string, string>();

/** The boundary of the update of a plugin: every page that hears this runs it. */
const ENTRY = "/@gwenjs/gwen-entry";

/**
 * False when Vite could not read the new module: `swap` is kept. A module that threw ran
 * `import.meta.hot` first, which drops its accept callback: the next good read runs the swap.
 */
export function wasRead(
  file: string,
  next: Record<string, unknown> | undefined,
  swap: Swap,
): next is Record<string, unknown> {
  // Vite read it: a read of before is old.
  reads.delete(file);
  if (next === undefined) unapplied.set(file, { ...unapplied.get(file), swap });
  else forget(file);
  return next !== undefined;
}

/** The last save of `file` runs: it is not kept or named any more. */
function forget(file: string): void {
  unapplied.delete(file);
  printed.delete(file);
  dropFileError(file);
}

/** The file of a URL path of Vite, from the root. */
function fileOf(path: unknown): string {
  const url = String(path);
  return url.slice(url.startsWith("/@fs/") ? 5 : 1);
}

/** A module that could not be fetched, such as a syntax error: the overlay of Vite says it. */
function notFetched(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  const failures = ["dynamically imported module", "Importing a module script"];
  return failures.some((failure) => error.message.includes(failure));
}

/** `message` without the `?t=` Vite adds to a URL: the same reason at each read. */
function unstamped(message: string): string {
  const [head = "", ...parts] = message.split("?t=");
  return parts.reduce((text, part) => {
    let end = 0;
    while ("0123456789".includes(part[end] ?? "-")) end += 1;
    const rest = part.slice(end);
    return text + (rest.startsWith("&") ? `?${rest.slice(1)}` : rest);
  }, head);
}

/** Name the file on the page, and print its line once per reason. */
function notApplied(hot: HotLike, file: string, error: unknown): void {
  const reason = unstamped(error instanceof Error ? error.message : String(error));
  showFileError(hot, file, error, reason);
  if (printed.get(file) === reason) return;
  printed.set(file, reason);
  hot.send("gwen:hmr-report", { notApplied: { file, reason } });
}

/**
 * Import the URL the client of Vite imported: the same module, or the same throw, run once.
 * A failure of a file in `saved` is shown anew, closed or not.
 */
async function readAgain(
  hot: HotLike,
  base: string,
  update: Update,
  saved: ReadonlySet<string> | undefined,
) {
  const [path = "", query] = String(update.acceptedPath).split("?");
  const flag = update.explicitImportRequired === true ? "import&" : "";
  const rest = query === undefined ? "" : `&${query}`;
  const root = base.endsWith("/") ? base.slice(0, -1) : base;
  // The client of Vite writes a virtual module this way.
  const module = path.startsWith("/") ? path : `/@id/${path.replace("\0", "__x00__")}`;
  const url = `${root}${module}?${flag}t=${String(update.timestamp)}${rest}`;
  // The server tells every page of every save: read only what this one runs.
  const boundary = String(update.path);
  const kept = unapplied.get(fileOf(boundary));
  if (kept === undefined && boundary !== ENTRY) return;
  // The boundary of a plugin is the entry: its file is the one the update accepts.
  const file = fileOf(kept === undefined ? path : boundary);
  if (kept !== undefined) unapplied.set(file, { swap: kept.swap, update });
  const run = {};
  reads.set(file, run);
  let read: Record<string, unknown>;
  try {
    // An absolute URL: Vite adds no query to it.
    read = await import(/* @vite-ignore */ new URL(url, location.href).href);
  } catch (error) {
    if (reads.get(file) !== run || notFetched(error)) return;
    if (saved?.has(file) === true) dropFileError(file);
    notApplied(hot, file, error);
    return;
  }
  if (reads.get(file) !== run) return;
  if (kept === undefined) forget(file);
  else await kept.swap(read);
}

/** Returns what stops the `window` listener: the entry calls it when its body runs. */
export function watchFileReads(hot: HotLike, base: string): () => void {
  const onError = ({ error }: ErrorEvent): void => {
    if (error !== null && error !== undefined) firstLoadFailed(hot, error);
  };
  window.addEventListener("error", onError);
  // By update timestamp: the files that were saved. Vite can name an importer in its update.
  const saves = new Map<unknown, ReadonlySet<string>>();
  hot.on("gwen:saved", (payload) => {
    if (!isRecord(payload) || !Array.isArray(payload.urls)) return;
    saves.set(payload.timestamp, new Set(payload.urls.map(fileOf)));
  });
  hot.on("vite:afterUpdate", (payload) => {
    if (!isRecord(payload) || !Array.isArray(payload.updates)) return;
    const updates: unknown[] = payload.updates;
    const saved = updates.filter(isRecord).filter((update) => update.type === "js-update");
    const [first] = saved;
    if (first === undefined) return;
    const names = new Set(saved.map((update) => fileOf(update.path)));
    const changed = saves.get(first.timestamp);
    saves.delete(first.timestamp);
    for (const update of saved) void readAgain(hot, base, update, changed);
    // What a kept file lacks can be in a file just saved: it is read again, once.
    for (const [file, { update }] of unapplied) {
      if (update === undefined || names.has(file)) continue;
      void readAgain(hot, base, { ...update, timestamp: first.timestamp }, changed);
    }
  });
  return () => window.removeEventListener("error", onError);
}
