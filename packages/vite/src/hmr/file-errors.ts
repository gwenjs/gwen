/**
 * A throw while a file is read. At the first load no engine exists: a listener on `window` hears it.
 * After a save, Vite only logs it: the module is imported again for its rejection. Dev only.
 */
import { isRecord } from "./applied.js";
import { dropFileError, firstLoadFailed, showFileError } from "./page-errors.js";
import type { HotLike } from "./runtime.js";

type Swap = (next: Record<string, unknown>) => Promise<void>;

/** By file: the swap of a save that Vite could not read. */
const unapplied = new Map<string, Swap>();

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
  if (next === undefined) unapplied.set(file, swap);
  else unapplied.delete(file);
  return next !== undefined;
}

/** A module that could not be fetched, such as a syntax error: the overlay of Vite says it. */
function notFetched(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  const failures = ["dynamically imported module", "Importing a module script"];
  return failures.some((failure) => error.message.includes(failure));
}

/** Import the URL the client of Vite imported: the same module, or the same throw, run once. */
async function readAgain(hot: HotLike, base: string, update: Record<string, unknown>) {
  const [path = "", query] = String(update.acceptedPath).split("?");
  const flag = update.explicitImportRequired === true ? "import&" : "";
  const rest = query === undefined ? "" : `&${query}`;
  const root = base.endsWith("/") ? base.slice(0, -1) : base;
  // The client of Vite writes a virtual module this way.
  const module = path.startsWith("/") ? path : `/@id/${path.replace("\0", "__x00__")}`;
  const url = `${root}${module}?${flag}t=${String(update.timestamp)}${rest}`;
  // A file that throws again is shown anew, closed or not.
  dropFileError(path);
  // The server tells every page of every save: read only what this one runs.
  const boundary = String(update.path);
  const swap = unapplied.get(boundary.slice(boundary.startsWith("/@fs/") ? 5 : 1));
  if (swap === undefined && boundary !== ENTRY) return;
  let read: Record<string, unknown>;
  try {
    // An absolute URL: Vite adds no query to it.
    read = await import(/* @vite-ignore */ new URL(url, location.href).href);
  } catch (error) {
    if (!notFetched(error)) showFileError(hot, path, error);
    return;
  }
  await swap?.(read);
}

/** Returns what stops the `window` listener: the entry calls it when its body runs. */
export function watchFileReads(hot: HotLike, base: string): () => void {
  const onError = ({ error }: ErrorEvent): void => {
    if (error !== null && error !== undefined) firstLoadFailed(hot, error);
  };
  window.addEventListener("error", onError);
  hot.on("vite:afterUpdate", (payload) => {
    if (!isRecord(payload) || !Array.isArray(payload.updates)) return;
    const updates: unknown[] = payload.updates;
    for (const update of updates) {
      if (isRecord(update) && update.type === "js-update") void readAgain(hot, base, update);
    }
  });
  return () => window.removeEventListener("error", onError);
}
