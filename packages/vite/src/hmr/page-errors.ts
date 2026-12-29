/** The message of a failure on the page, in dev. The dev server gives its place in the source. */
import type { GwenEngine } from "@gwenjs/core";
import type { GwenHotReport } from "@gwenjs/core/hmr";
import type { GwenErrorPayload } from "@gwenjs/schema";
import { framesOf, isRecord } from "./applied.js";
import type { HotLike } from "./runtime.js";

/** Set to `false` by `gwen:hmr` when `server.hmr.overlay` is `false`. */
declare const __GWEN_PAGE_ERRORS__: boolean | undefined;

type Owner = { readonly kind: string; readonly name: string };
type Applied = Extract<GwenHotReport, { status: "applied" }>;

interface Shown {
  readonly owner: Owner;
  readonly message: string;
  readonly error: unknown;
  readonly files: readonly string[];
  readonly id: number;
  readonly text: HTMLElement;
  closed: boolean;
  /** A file of the stack was saved: the same message again is shown anew. */
  stale: boolean;
}

const shown = new Map<string, Shown>();
/** Shows the last failure of each owner again, closed or not: for a save of it that fails. */
const latest = new Map<string, () => void>();
let strip: HTMLElement | undefined;
let asked = 0;
let listening = false;
let loadFailed = false;
let sceneFailure: { readonly scene: string; readonly error: unknown } | undefined;

function drop(match: (entry: Shown) => boolean): void {
  for (const [key, entry] of shown) {
    if (!match(entry)) continue;
    entry.text.parentElement?.remove();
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
  if (!isRecord(payload) || !Array.isArray(payload.updates)) return;
  const paths = payload.updates.map((update) => (isRecord(update) ? String(update.path) : ""));
  for (const [key, entry] of shown) {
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

function showError(hot: HotLike, owner: Owner, error: unknown, fallback = ""): void {
  if (typeof __GWEN_PAGE_ERRORS__ !== "undefined" && !__GWEN_PAGE_ERRORS__) return;
  listen(hot);
  const key = `${owner.kind}:${owner.name}`;
  latest.set(key, () => showError(hot, owner, error, fallback));
  // The same thrown value again, from `bootstrap()` or a rejected promise, is already shown.
  const known = [...shown.values()].some((each) => each.error === error && !each.stale);
  if (error !== undefined && known) return;
  const message = error instanceof Error ? error.message : String(error ?? fallback);
  const last = shown.get(key);
  if (last !== undefined && last.message === message && !last.stale) return;
  last?.text.parentElement?.remove();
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
  const entry: Shown = { owner, message, error, files, id, text, closed: false, stale: false };
  element.addEventListener("click", () => {
    element.remove();
    entry.closed = true;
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

/** Show the failures of `engine`: those core reports with a thrown value, and any `fatal`. */
export function watchPageErrors(engine: GwenEngine, hot: HotLike): void {
  listen(hot);
  engine.hooks.hook("scene:error", (failure) => void (sceneFailure = failure));
  engine.errors.on((event) => {
    const core = event.code.startsWith("CORE:") && event.error !== undefined;
    if (event.level === "fatal" || (event.level === "error" && core)) {
      showError(hot, ownerOf(event), event.error, event.message);
    }
  });
  engine.hooks.hook("engine:stop", () => drop(() => !loadFailed));
}

/** `bootstrap()` failed. Nothing is kept: the next update the server sends loads the page again. */
export function firstLoadFailed(hot: HotLike, error: unknown): void {
  if (loadFailed) return;
  loadFailed = true;
  hot.on("vite:beforeUpdate", () => location.reload());
  showError(hot, { kind: "game", name: "first load" }, error);
}

/** A swap removes the message of what was saved, or of a stack file that ran. A failed one shows it. */
export function savedPageErrors(report: Applied, file: string): Applied {
  const failed = (report.failed ?? 0) > 0;
  const ran = !failed && report.count > 0 && file !== "";
  drop(
    ({ owner, files }) =>
      (owner.kind === report.kind && owner.name === report.name) ||
      (ran && files.some((path) => path.endsWith(`/${file}`))),
  );
  if (failed) latest.get(`${report.kind}:${report.name}`)?.();
  return report;
}
