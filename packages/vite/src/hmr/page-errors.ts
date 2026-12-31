/** The message of a failure on the page, in dev. The dev server gives its place in the source. */
import type { GwenEngine } from "@gwenjs/core";
import type { GwenHotReport } from "@gwenjs/core/hmr";
import { getCurrentScope } from "@gwenjs/kit";
import { CoreErrorCodes } from "@gwenjs/schema";
import type { GwenErrorPayload } from "@gwenjs/schema";
import { framesOf, isRecord } from "./applied.js";
import type { HotLike } from "./runtime.js";

/** Set to `false` by `gwen:hmr` when `server.hmr.overlay` is `false`. */
declare const __GWEN_PAGE_ERRORS__: boolean | undefined;

type Owner = { readonly kind: string; readonly name: string };
type Applied = Extract<GwenHotReport, { status: "applied" }>;

interface Options {
  readonly message?: string;
  readonly key?: string;
  /** A package asked for it with `showOnPage`: shown even if its `error` is already on the page. */
  readonly byPackage?: boolean;
  readonly past?: boolean;
}

interface Shown {
  readonly owner: Owner;
  readonly message: string;
  readonly error: unknown;
  readonly files: readonly string[];
  readonly id: number;
  readonly element: HTMLElement;
  readonly text: HTMLElement;
  closed: boolean;
  /** A file of the stack was saved: the same message again is shown anew. */
  stale: boolean;
  readonly byPackage: boolean;
  /** Not emitted again since a swap began. */
  old: boolean;
  /** Of a start of its scene that is over: its next good start removes it. */
  past: boolean;
  /** Of a start that failed and was rolled back: no save removes it, a click drops it. */
  kept: boolean;
}

const shown = new Map<string, Shown>();
/** The errors of the messages a click closed: the rejection of such a move says nothing. */
const dismissed = new Set<unknown>();
/** Shows the last failure of each owner again, closed or not: for a save of it that fails. */
const latest = new Map<string, () => void>();
let strip: HTMLElement | undefined;
let asked = 0;
let listening = false;
let loadFailed = false;
let stopped = false;
/** The messages of before this update of Vite are marked old. */
let marked = false;
let sceneFailure: { readonly scene: string; readonly error: unknown } | undefined;

function drop(match: (entry: Shown) => boolean): void {
  for (const [key, entry] of shown) {
    if (!match(entry)) continue;
    entry.element.remove();
    shown.delete(key);
  }
}

function showPlace(payload: unknown): void {
  if (!isRecord(payload) || !isRecord(payload.place)) return;
  const { file, line } = payload.place;
  for (const entry of shown.values()) {
    if (entry.id === payload.id) entry.text.append(`\n${String(file)}:${String(line)}`);
  }
}

/** Before an update is applied: a closed message of a saved file can come back. */
function touch(payload: unknown): void {
  marked = false;
  if (!isRecord(payload) || !Array.isArray(payload.updates)) return;
  const paths = payload.updates.map((update) => (isRecord(update) ? String(update.path) : ""));
  for (const [key, entry] of shown) {
    // A file is named until it is applied: `readAgain` drops its message when it was saved.
    if (entry.owner.kind === "file") continue;
    if (!entry.files.some((file) => paths.some((path) => file.endsWith(path)))) continue;
    if (entry.closed) shown.delete(key);
    else entry.stale = true;
  }
}

function listen(hot: HotLike): void {
  if (listening) return;
  listening = true;
  hot.on("gwen:error-place", showPlace);
  hot.on("vite:beforeUpdate", touch);
}

/** A strip on `<html>`, since a game can empty `body`. A click must not move its focus. */
function append(element: HTMLElement): void {
  if (strip === undefined) {
    strip = document.createElement("div");
    strip.style.cssText =
      "position:fixed;inset:0 0 auto;max-height:40vh;overflow:auto;z-index:2147483647";
    strip.addEventListener("mousedown", (event) => event.preventDefault());
  }
  if (!strip.isConnected) document.documentElement.append(strip);
  strip.append(element);
}

function textOf(error: unknown, fallback = ""): string {
  return error instanceof Error ? error.message : String(error ?? fallback);
}

function showError(hot: HotLike, owner: Owner, error: unknown, options: Options = {}): void {
  if (typeof __GWEN_PAGE_ERRORS__ !== "undefined" && !__GWEN_PAGE_ERRORS__) return;
  listen(hot);
  const { message = textOf(error), key = `${owner.kind}:${owner.name}` } = options;
  const { byPackage = false, past = false } = options;
  latest.set(key, () => showError(hot, owner, error, options));
  const last = shown.get(key);
  if (last !== undefined && last.message === message && !last.stale) {
    last.old = false;
    last.past = past;
    last.kept = false; // a new report of it: a save that fails in place
    return;
  }
  // The same thrown value again, from `bootstrap()` or a rejected promise, is already shown.
  const known = [...shown.values()].some((each) => each.error === error && !each.stale);
  // Each file that was not applied is named, also when two of them throw the same value.
  if (!byPackage && owner.kind !== "file" && error !== undefined && known) return;
  last?.element.remove();
  const element = document.createElement("div");
  element.setAttribute("role", "alert");
  element.style.cssText =
    "display:flex;gap:1em;padding:8px;background:#300;color:#fff;font:13px monospace;cursor:pointer";
  const text = document.createElement("span");
  text.style.cssText = "flex:1;white-space:pre-wrap";
  text.textContent = `${`${owner.kind} ${owner.name}`.trim()}\n${message}`;
  const close = document.createElement("button");
  close.tabIndex = -1;
  close.textContent = "×";
  element.append(text, close);
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  const files = framesOf(stack).map((frame) => new URL(frame.url).pathname);
  const id = ++asked;
  const flags = { closed: false, stale: false, old: false, past, kept: false };
  const entry: Shown = { owner, message, error, files, id, element, text, byPackage, ...flags };
  element.addEventListener("click", () => {
    element.remove();
    entry.closed = true;
    dismissed.add(error);
    if (entry.kept) shown.delete(key);
  });
  shown.set(key, entry);
  append(element);
  if (stack !== "") hot.send("gwen:error-stack", { id, stack });
}

const PREFIXES = ["scene", "system", "actor", "pool", "engine", "entity", "zone"];

/** The owner of a bus event: its target, else its source. A bare source can be a scene. */
function ownerOf({ target, source, code, error, message, context }: GwenErrorPayload): Owner {
  if (target !== undefined) return { kind: target.kind, name: target.name };
  // Every zone a save rebuilt has this `source`: its message names it.
  if (source === "zone-hot-swap") return { kind: "zone", name: message.split('"')[1] ?? "" };
  const [kind = "", ...name] = (source ?? "").split(":");
  if (PREFIXES.includes(kind)) return { kind, name: name.join(":") };
  const scene = sceneFailure?.error === error && sceneFailure?.scene === source;
  // Else a bare source of a setup is a plugin whose install was rejected.
  const other = context?.phase === "setup" ? "plugin" : "";
  return { kind: scene ? "scene" : other, name: (source || code).split("?")[0] ?? code };
}

/** The owner of a message a package asked for: its target, else the scope that runs `emit`. */
function askerOf({ target }: GwenErrorPayload): Owner | undefined {
  if (target !== undefined) return { kind: target.kind, name: target.name };
  const scope = getCurrentScope();
  if (scope === null) return undefined;
  const { type, name = scope.meta.id } = scope.meta;
  // `onEnter` runs in the `entry` zone of its scene.
  const entering = type === "zone" && name === "entry" && scope.scene !== null;
  return entering ? { kind: "scene", name: scope.scene } : { kind: type, name };
}

function showAsked(hot: HotLike, event: GwenErrorPayload): void {
  const { code, error, message, source } = event;
  const owner = askerOf(event);
  const asked = { message, byPackage: true };
  if (owner !== undefined) return showError(hot, owner, error, asked);
  const name = source || code;
  showError(hot, { kind: "", name }, error, { ...asked, key: `:${source ?? ""}:${code}` });
}

/** A start of `scene` is over, left or failed. */
function ended(scene: string): void {
  for (const entry of shown.values()) {
    if (entry.owner.kind === "scene" && entry.owner.name === scene) entry.past = true;
  }
}

/**
 * `scene` is in again after a start of it failed, with the params from before: the message of that
 * failure stays.
 */
function keep(scene: string): void {
  const key = `scene:${scene}`;
  const entry = shown.get(key);
  if (entry?.past !== true) return;
  latest.delete(key); // no save brings it back
  if (entry.closed) shown.delete(key);
  else entry.kept = true;
}

/**
 * Show the failures of `engine`: those core reports with a thrown value, any `fatal`, and what a
 * package emits with `showOnPage`.
 */
export function watchPageErrors(engine: GwenEngine, hot: HotLike): void {
  stopped = false;
  // A rollback: a scene leaves or sleeps, the next start fails, and the same name is in again.
  let left: string | undefined;
  let failed: string | undefined;
  /** A rollback from a failed preload: no `scene:error`, and no message of its own. */
  let unloaded: string | undefined;
  engine.hooks.hook("scene:leave", (name) => {
    left = name;
    ended(name);
  });
  engine.hooks.hook("scene:sleep", (name) => {
    left = name;
  });
  // An overlay closed: a later start of it is not a rollback.
  engine.hooks.hook("scene:stack", () => {
    left = undefined;
  });
  engine.hooks.hook("scene:error", (failure) => {
    sceneFailure = failure;
    failed = left === failure.scene ? left : undefined;
    left = undefined;
    ended(failure.scene);
  });
  engine.hooks.hook("scene:enter", (name) => {
    if (failed === name) keep(name);
    else {
      drop(
        ({ past, kept, owner }) =>
          past && !(kept && unloaded === name) && owner.kind === "scene" && owner.name === name,
      );
    }
    left = failed = unloaded = undefined;
  });
  engine.errors.on((event) => {
    if (event.code === CoreErrorCodes.SCENE_PRELOAD_FAILED) {
      // Its return is the rollback: if it fails, that is a failure with nothing to go back to.
      unloaded = left;
      left = undefined;
    }
    // A move the game does not read rejects after the click, with the error of the closed message.
    if (event.code === CoreErrorCodes.UNHANDLED_REJECTION && dismissed.delete(event.error)) return;
    if (event.showOnPage === true) return showAsked(hot, event);
    const core = event.code.startsWith("CORE:") && event.error !== undefined;
    if (event.level === "fatal" || (event.level === "error" && core)) {
      const message = textOf(event.error, event.message);
      // The report of a start that failed comes after its `scene:error`.
      const past = sceneFailure !== undefined && sceneFailure.error === event.error;
      showError(hot, ownerOf(event), event.error, { message, past });
    }
  });
  engine.hooks.hook("engine:stop", () => {
    stopped = !loadFailed;
    drop(() => !loadFailed);
  });
}

/** `bootstrap()` failed. Nothing is kept: the next update the server sends loads the page again. */
export function firstLoadFailed(hot: HotLike, error: unknown): void {
  if (loadFailed) return;
  loadFailed = true;
  hot.on("vite:beforeUpdate", () => location.reload());
  showError(hot, { kind: "game", name: "first load" }, error);
}

/** A save of `file` could not be read, for `message`. Nothing once the engine stopped. */
export function showFileError(hot: HotLike, file: string, error: unknown, message: string): void {
  if (!stopped) showError(hot, { kind: "file", name: file }, error, { message });
}

export function dropFileError(file: string): void {
  shown.get(`file:${file}`)?.element.remove();
  shown.delete(`file:${file}`);
}

/**
 * Run a swap of a save: what the new code does not emit again is of the old code. Marked at the
 * first swap of an update only, so a later one keeps what an earlier one emitted.
 */
export function swapping<T>(swap: () => T): T {
  if (!marked) for (const entry of shown.values()) entry.old = true;
  marked = true;
  return swap();
}

/** A swap removes the message of what was saved, or of a stack file that ran. A failed one shows it. */
export function savedPageErrors(report: Applied, file: string): Applied {
  const failed = (report.failed ?? 0) > 0;
  const ran = !failed && report.count > 0 && file !== "";
  const swapped = ({ kind, name }: Owner) => kind === report.kind && name === report.name;
  // What a package emitted again during the swap is of the new code.
  drop(
    ({ kept, byPackage, old, owner, files }) =>
      // A file stays named until it is applied: `dropFileError` removes it.
      owner.kind !== "file" &&
      !kept &&
      (!byPackage || old) &&
      (swapped(owner) || (ran && files.some((path) => path.endsWith(`/${file}`)))),
  );
  // Such a message is shown, even if it was closed.
  for (const entry of shown.values()) {
    if (!swapped(entry.owner) || !entry.closed) continue;
    entry.closed = false;
    append(entry.element);
  }
  if (failed) latest.get(`${report.kind}:${report.name}`)?.();
  return report;
}
