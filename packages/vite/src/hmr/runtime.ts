import {
  hotCompareComponent,
  hotReplaceActor,
  hotReplaceLayout,
  hotReplacePlugin,
  hotReplaceScene,
  hotReplaceSystem,
  hotReplaceZone,
} from "@gwenjs/core/hmr";
import type { GwenHotReloadReason, GwenHotReport } from "@gwenjs/core/hmr";
import type { ComponentDefinition, ComponentSchema, GwenEngine } from "@gwenjs/core";
import type { ActorDefinition, LayoutDefinition, PlaceHandle } from "@gwenjs/core/actor";
import type { SceneFactory } from "@gwenjs/core/scene";
import type { ZoneDefinition } from "@gwenjs/core/zone";
import type { DiscoverablePlugin } from "@gwenjs/core/system";
import { errorDocsUrl } from "@gwenjs/schema";
import type { GwenPlugin } from "@gwenjs/schema";
import { ViteErrorCodes } from "../errors.generated.js";
import { appliedLine } from "./applied.js";

const HMR_CODES = [
  ViteErrorCodes.HMR_NO_BOUNDARY,
  ViteErrorCodes.HMR_FILE_LIST_CHANGED,
  ViteErrorCodes.HMR_SCENE_SET_CHANGED,
  ViteErrorCodes.HMR_COMPONENT_LAYOUT_CHANGED,
  ViteErrorCodes.HMR_PLUGIN_IN_USE,
  ViteErrorCodes.HMR_EXTENSION_API_MISMATCH,
  ViteErrorCodes.HMR_PLUGIN_SWAP_FAILED,
  ViteErrorCodes.HMR_ENGINE_NOT_RUNNING,
  ViteErrorCodes.HMR_MODULE_CHANGED,
  ViteErrorCodes.HMR_CONFIG_CHANGED,
  ViteErrorCodes.HMR_WASM_REBUILT,
] as const;

export type ViteHmrCode = (typeof HMR_CODES)[number];

export interface GwenHmrReload {
  readonly code: ViteHmrCode;
  readonly file: string;
  readonly reason: string;
}

export interface HotLike {
  accept(...args: unknown[]): void;
  on(event: string, cb: (payload: unknown) => void): void;
  send(event: string, data?: unknown): void;
}

type ExportKind = "system" | "actor" | "scene" | "layout" | "zone" | "component";

type SystemFactory = (...args: never[]) => DiscoverablePlugin;
type AnyActor = ActorDefinition<unknown, unknown>;
type AnyLayout = LayoutDefinition<Record<string, PlaceHandle<unknown>>>;
type ComponentLayout = Pick<ComponentDefinition<ComponentSchema>, "name" | "_fields">;

export const RELOAD_KEY = "gwen:hmr-reload";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isHmrCode(value: unknown): value is ViteHmrCode {
  if (typeof value !== "string") return false;
  for (const code of HMR_CODES) {
    if (code === value) return true;
  }
  return false;
}

function isReload(value: unknown): value is GwenHmrReload {
  if (!isRecord(value)) return false;
  const code = value.code;
  const file = value.file;
  const reason = value.reason;
  return isHmrCode(code) && typeof file === "string" && typeof reason === "string";
}

function readReload(raw: string): GwenHmrReload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return isReload(parsed) ? parsed : null;
}

function hintFor(code: ViteHmrCode): string {
  switch (code) {
    case ViteErrorCodes.HMR_NO_BOUNDARY:
      return "This update cannot be applied in place. Export GWEN definitions from the module, keep their export, actor, system and zone names, or let the page reload.";
    case ViteErrorCodes.HMR_FILE_LIST_CHANGED:
      return "A file was added, removed, or renamed. The page reloads so the new file list is loaded.";
    case ViteErrorCodes.HMR_SCENE_SET_CHANGED:
      return "The set of scenes changed. Keep the scene name, or let the page reload.";
    case ViteErrorCodes.HMR_COMPONENT_LAYOUT_CHANGED:
      return "A component field layout changed. Keep the same fields, or reload so stored rows are rebuilt.";
    case ViteErrorCodes.HMR_PLUGIN_IN_USE:
      return "A plugin that does not name the swapped plugin requires its service, or a scene or a plugin outside it and the plugins that name it read it, or the plugin was renamed. Nothing was removed. The page reloads.";
    case ViteErrorCodes.HMR_EXTENSION_API_MISMATCH:
      return "The new plugin no longer matches the extension API a plugin that requires it was built for. Rebuild that plugin for the new API, or let the page reload.";
    case ViteErrorCodes.HMR_PLUGIN_SWAP_FAILED:
      return "A plugin that requires the swapped plugin could not be installed again. The page reloads.";
    case ViteErrorCodes.HMR_ENGINE_NOT_RUNNING:
      return "The engine is not idle or running, so the swap did not finish. The page reloads.";
    case ViteErrorCodes.HMR_MODULE_CHANGED:
      return "This module is not swapped in place. The dev server restarts and the page does not reload by itself.";
    case ViteErrorCodes.HMR_CONFIG_CHANGED:
      return "The GWEN config changed. The dev server restarts and the page does not reload by itself.";
    case ViteErrorCodes.HMR_WASM_REBUILT:
      return "The WASM core was rebuilt. The page reloads so the new core is loaded.";
  }
}

function renderReload(reload: GwenHmrReload): string {
  const hint = hintFor(reload.code);
  return `[GWEN HMR] full reload — ${reload.reason} (${reload.file})\nFix: ${hint}\nSee ${errorDocsUrl(reload.code)} (${reload.code})`;
}

export function reloadCodeOf(reason: GwenHotReloadReason): ViteHmrCode {
  switch (reason) {
    case "engine-not-running":
      return ViteErrorCodes.HMR_ENGINE_NOT_RUNNING;
    case "component-layout-changed":
      return ViteErrorCodes.HMR_COMPONENT_LAYOUT_CHANGED;
    case "scene-set-changed":
      return ViteErrorCodes.HMR_SCENE_SET_CHANGED;
    case "plugin-in-use":
      return ViteErrorCodes.HMR_PLUGIN_IN_USE;
    case "extension-api-mismatch":
      return ViteErrorCodes.HMR_EXTENSION_API_MISMATCH;
    case "plugin-swap-failed":
      return ViteErrorCodes.HMR_PLUGIN_SWAP_FAILED;
  }
}

function storeReload(hot: HotLike, reload: GwenHmrReload): void {
  // No warn here: the next load prints the reason once, from `showStoredReload`.
  sessionStorage.setItem(RELOAD_KEY, JSON.stringify(reload));
  hot.send("gwen:hmr-report", reload);
}

export function requestReload(hot: HotLike, reload: GwenHmrReload): void {
  storeReload(hot, reload);
  location.reload();
}

export function recordNoBoundary(hot: HotLike, file: string | undefined): void {
  if (sessionStorage.getItem(RELOAD_KEY) !== null) return;
  storeReload(hot, {
    code: ViteErrorCodes.HMR_NO_BOUNDARY,
    file: file ?? "",
    reason: "no module accepted this update",
  });
}

export function showStoredReload(): void {
  const raw = sessionStorage.getItem(RELOAD_KEY);
  if (raw === null) return;
  sessionStorage.removeItem(RELOAD_KEY);
  const parsed = readReload(raw);
  if (parsed === null) return;
  console.warn(renderReload(parsed));
}

/** These codes restart the server. A page reload here would load from the old server before the restart replaces it. */
function restartsServer(code: ViteHmrCode): boolean {
  return code === ViteErrorCodes.HMR_MODULE_CHANGED || code === ViteErrorCodes.HMR_CONFIG_CHANGED;
}

export function persistReload(hot: HotLike, payload: unknown): void {
  if (!isReload(payload)) return;
  if (restartsServer(payload.code)) storeReload(hot, payload);
  else requestReload(hot, payload);
}

function isSystem(value: unknown): value is SystemFactory {
  return typeof value === "function";
}

function isActor(value: unknown): value is AnyActor {
  return isRecord(value) && typeof value.__actorName__ === "string";
}

function isScene(value: unknown): value is SceneFactory {
  return (
    isRecord(value) && typeof value.sceneName === "string" && typeof value.factory === "function"
  );
}

function isZone(value: unknown): value is ZoneDefinition<unknown> {
  return isRecord(value) && typeof value.zoneName === "string" && isRecord(value.options);
}

function isLayout(value: unknown): value is AnyLayout {
  return (
    isRecord(value) &&
    typeof value.__layoutName__ === "string" &&
    typeof value._factory === "function"
  );
}

function isComponent(value: unknown): value is ComponentLayout {
  if (!isRecord(value)) return false;
  if (typeof value.name !== "string") return false;
  return Array.isArray(value._fields);
}

function isExportKind(value: string): value is ExportKind {
  return (
    value === "system" ||
    value === "actor" ||
    value === "scene" ||
    value === "layout" ||
    value === "zone" ||
    value === "component"
  );
}

async function dispatch(
  kind: ExportKind,
  prev: unknown,
  next: unknown,
): Promise<GwenHotReport | null> {
  if (kind === "system" && isSystem(prev) && isSystem(next)) {
    return hotReplaceSystem<never[]>(prev, next);
  }
  if (kind === "actor" && isActor(prev) && isActor(next)) {
    return hotReplaceActor<unknown, unknown>(prev, next);
  }
  if (kind === "scene" && isScene(prev) && isScene(next)) return hotReplaceScene(prev, next);
  if (kind === "layout" && isLayout(prev) && isLayout(next)) {
    return hotReplaceLayout<Record<string, PlaceHandle<unknown>>>(prev, next);
  }
  if (kind === "zone" && isZone(prev) && isZone(next)) return hotReplaceZone(next, prev);
  if (kind === "component" && isComponent(prev) && isComponent(next)) {
    return hotCompareComponent(prev, next);
  }
  return null;
}

function publish(hot: HotLike, report: GwenHotReport, file: string): void {
  if (report.status === "reload") {
    const reason = report.detail ?? report.reason;
    requestReload(hot, { code: reloadCodeOf(report.reason), file, reason });
    return;
  }
  console.info(appliedLine(report));
  hot.send("gwen:hmr-report", { applied: savedPageErrors(report, file) });
}

export async function applyHotUpdate(
  hot: HotLike,
  prev: Record<string, readonly [string, unknown]>,
  next: Record<string, unknown> | undefined,
  file = "",
): Promise<void> {
  if (!wasRead(file, next, (now) => applyHotUpdate(hot, prev, now, file))) return;
  for (const name of Object.keys(prev)) {
    if (next[name] === undefined) {
      requestReload(hot, {
        code: ViteErrorCodes.HMR_NO_BOUNDARY,
        file,
        reason: `export "${name}" was removed or renamed`,
      });
      return;
    }
    // A rename reloads: no swap carries one name to another, and what holds the old definition
    // would keep its code.
    // Every export is read before the first swap: a file that renames one swaps none of them.
    // The docs cite lines below this loop: its length does not change.
    const reason = renameOf(name, prev[name], next[name]);
    if (reason !== undefined) {
      requestReload(hot, {
        code: ViteErrorCodes.HMR_NO_BOUNDARY,
        file,
        reason,
      });
      return;
    }
  }
  for (const name of Object.keys(prev)) {
    const slot = prev[name];
    const value = next[name];
    if (slot === undefined || value === undefined) continue;
    const kindLabel = slot[0];
    if (!isExportKind(kindLabel)) {
      requestReload(hot, {
        code: ViteErrorCodes.HMR_NO_BOUNDARY,
        file,
        reason: `export "${name}" changed kind`,
      });
      return;
    }
    const report = await swapping(() => dispatchPruned(kindLabel, slot[1], value));
    if (report === null) {
      requestReload(hot, {
        code: ViteErrorCodes.HMR_NO_BOUNDARY,
        file,
        reason: `export "${name}" changed kind`,
      });
      return;
    }
    publish(hot, report, file);
    if (report.status === "reload") return;
  }
}

export async function applyPluginUpdate(
  hot: HotLike,
  engine: GwenEngine | undefined,
  prev: readonly (() => GwenPlugin)[],
  next: readonly (() => GwenPlugin)[] | undefined,
): Promise<void> {
  if (next === undefined) return;
  if (engine === undefined) {
    requestReload(hot, {
      code: ViteErrorCodes.HMR_ENGINE_NOT_RUNNING,
      file: "",
      reason: "the engine is not running",
    });
    return;
  }
  const limit = prev.length < next.length ? prev.length : next.length;
  for (let index = 0; index < limit; index += 1) {
    const before = prev[index];
    const after = next[index];
    if (before === undefined || after === undefined) continue;
    if (before === after) continue;
    const previous = before();
    const report = await swapping(() => pluginPruned(engine, previous.name, after()));
    publish(hot, report, "");
    if (report.status === "reload") return;
  }
}

// At the end of the file: `docs/api/errors.md` and `vite.md` cite its lines.
import { savedPageErrors, swapping, watchPageErrors as watchPages } from "./page-errors.js";
import { wasRead } from "./file-errors.js";
export { firstLoadFailed } from "./page-errors.js";
export { watchFileReads } from "./file-errors.js";

/** By actor file: the module run that ended last, or null once Vite pruned the file. */
const actorFiles = new Map<string, object | null>();
/** By module run: the actor names it defines. */
const actorNames = new WeakMap<object, Set<string>>();

function namesOf(run: object): Set<string> {
  const names = actorNames.get(run) ?? new Set<string>();
  actorNames.set(run, names);
  return names;
}

/**
 * Dev: `definition` was made by the module run `run` of `file`. Its `__actorGone__` is true once the
 * file no longer defines the name: it ran again without it, or Vite pruned it.
 */
export function ownActor<T extends { readonly __actorName__: string }>(
  definition: T,
  run: object,
  file: string,
): T {
  const name = definition.__actorName__;
  namesOf(run).add(name);
  return Object.assign(definition, {
    __actorFile__: file,
    __actorGone__: (): boolean => {
      const last = actorFiles.get(file);
      if (last === undefined || last === run) return false;
      return last === null || !namesOf(last).has(name);
    },
  });
}

/** Dev: the module run `run` of `file` ended. It defines `names`, and those its calls made. */
export function ranActorFile(
  hot: { prune(cb: () => void): void } | undefined,
  run: object,
  file: string,
  names: readonly string[],
): void {
  for (const name of names) namesOf(run).add(name);
  actorFiles.set(file, run);
  hot?.prune(() => void actorFiles.set(file, null));
}

/** Whether Vite is applying an update. */
let updating = false;

export function watchPageErrors(engine: GwenEngine, hot: HotLike): void {
  hot.on("vite:beforeUpdate", () => void (updating = true));
  hot.on("vite:afterUpdate", () => void (updating = false));
  watchPages(engine, hot);
}

/** The wait of the last swap. Each wait follows it: swaps apply in the order Vite sent them. */
let pruned = Promise.resolve();

/**
 * Vite prunes a file a save drops after the updates it has queued: a swap that installs waits until
 * none is being applied.
 */
function afterPrune(): Promise<void> {
  if (actorFiles.size === 0) return pruned;
  pruned = pruned.then(async () => {
    do await new Promise((done) => setTimeout(done));
    while (updating);
  });
  return pruned;
}

async function dispatchPruned(
  kind: ExportKind,
  prev: unknown,
  next: unknown,
): Promise<GwenHotReport | null> {
  await afterPrune();
  return dispatch(kind, prev, next);
}

async function pluginPruned(
  engine: GwenEngine,
  name: string,
  next: GwenPlugin,
): Promise<GwenHotReport> {
  await afterPrune();
  return hotReplacePlugin(engine, name, next);
}

/** Whether `name` is `actor-<n>`, the name an actor gets when nothing wrote one. */
function isGenerated(name: string): boolean {
  const digits = name.startsWith("actor-") ? name.slice("actor-".length) : "";
  return digits !== "" && [...digits].every((digit) => digit >= "0" && digit <= "9");
}

/**
 * Why the save of the export `name` reloads: it renames the actor, system or zone it defines, or
 * its actor has no written name to keep.
 */
function renameOf(
  name: string,
  slot: readonly [string, unknown] | undefined,
  after: unknown,
): string | undefined {
  const kind = slot?.[0];
  const before = slot?.[1];
  if (isActor(before) && isActor(after)) {
    const from = before.__actorName__;
    const to = after.__actorName__;
    // The build cannot name every actor: such a one gets a new `actor-<n>` at each module run.
    if (from !== to && isGenerated(from) && isGenerated(to)) return unwritten(name, from);
    return renamed("actor", from, to);
  }
  if (kind === "system" && isSystem(before) && isSystem(after)) {
    return renamed("system", before.name, after.name);
  }
  if (kind === "zone" && isZone(before) && isZone(after)) {
    return renamed("zone", before.zoneName, after.zoneName);
  }
  return undefined;
}

/** No swap carries a counter name to the next one: the reason says which name to write. */
function unwritten(name: string, from: string): string {
  return name === "default"
    ? `actor "${from}" (export "default") has no written name: write defineActor("Name", …)`
    : `actor "${from}" has no written name: write defineActor("${name}", …)`;
}

function renamed(kind: string, from: string, to: string): string | undefined {
  return from === to ? undefined : `${kind} "${from}" was renamed "${to}"`;
}
