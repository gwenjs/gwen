/**
 * Canonical callee to the module sources that export it.
 * One table. Later passes only append a source.
 */

import type { GwenCallee } from "./types.js";

/** Every framework callee, in union order. */
const CALLEE_NAMES: readonly GwenCallee[] = [
  "defineSystem",
  "onUpdate",
  "useQuery",
  "useComponent",
  "defineScene",
  "onEnter",
  "onExit",
  "onPreload",
  "onTransitionExit",
  "defineSceneRouter",
  "defineActor",
  "definePrefab",
  "useActor",
  "defineLayout",
  "defineComponent",
  "withAsyncContext",
  "defineHooks",
  "useTween",
  "onBeforeUpdate",
  "onAfterUpdate",
  "onRender",
  "useService",
  "useWasmModule",
];

/** An engine entry: the id a plugin package writes, and the core module it stands for. */
export interface EngineEntry {
  readonly id: string;
  readonly target: string;
}

/**
 * The one table of engine entries. The build plugin resolves each id to its target. The pipeline
 * reads a callee imported from an id as the callee of its target.
 */
export const ENGINE_ENTRIES: readonly EngineEntry[] = [
  { id: "#gwen/core", target: "@gwenjs/core" },
  { id: "#gwen/bridge", target: "@gwenjs/core/bridge" },
  { id: "#gwen/system", target: "@gwenjs/core/system" },
  { id: "#gwen/actor", target: "@gwenjs/core/actor" },
  { id: "#gwen/scene", target: "@gwenjs/core/scene" },
  { id: "#gwen/tween", target: "@gwenjs/core/tween" },
];

/** Core module an engine entry id stands for, or null when `id` is not an engine entry. */
export function engineEntryTarget(id: string): string | null {
  for (const entry of ENGINE_ENTRIES) {
    if (entry.id === id) return entry.target;
  }
  return null;
}

/** Core `exports` keys that are not runtime subpaths: tooling, wasm artefacts, build modules. */
function isRuntimeExportKey(key: string): boolean {
  if (key === "./testing" || key === "./internal" || key === "./node") return false;
  if (key === "./package.json") return false;
  if (key.startsWith("./wasm/")) return false;
  return !key.endsWith("/module");
}

/** True when `rows` hold one entry per runtime subpath of core `exportKeys`, no more, no less. */
export function engineEntriesAgree(
  rows: readonly EngineEntry[],
  exportKeys: readonly string[],
): boolean {
  const expected = new Map<string, string>();
  for (const key of exportKeys) {
    if (!isRuntimeExportKey(key)) continue;
    if (key === ".") expected.set("#gwen/core", "@gwenjs/core");
    else expected.set(`#gwen/${key.slice(2)}`, `@gwenjs/core/${key.slice(2)}`);
  }
  if (rows.length === 0 || rows.length !== expected.size) return false;
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id) || expected.get(row.id) !== row.target) return false;
    seen.add(row.id);
  }
  return true;
}

export const CANONICAL: Record<GwenCallee, readonly string[]> = {
  defineSystem: ["@gwenjs/core/system"],
  onUpdate: ["@gwenjs/core/system"],
  useQuery: ["@gwenjs/core/system"],
  useComponent: ["@gwenjs/core/system"],
  defineScene: ["@gwenjs/core/scene"],
  onEnter: ["@gwenjs/core/scene"],
  onExit: ["@gwenjs/core/scene"],
  onPreload: ["@gwenjs/core/scene"],
  onTransitionExit: ["@gwenjs/core/scene"],
  defineSceneRouter: ["@gwenjs/core/scene"],
  defineActor: ["@gwenjs/core/actor"],
  definePrefab: ["@gwenjs/core/actor"],
  useActor: ["@gwenjs/core/actor"],
  defineLayout: ["@gwenjs/core/actor"],
  defineComponent: ["@gwenjs/core"],
  withAsyncContext: ["@gwenjs/core"],
  defineHooks: ["@gwenjs/core"],
  useTween: ["@gwenjs/core/tween"],
  onBeforeUpdate: ["@gwenjs/core/system"],
  onAfterUpdate: ["@gwenjs/core/system"],
  onRender: ["@gwenjs/core/system"],
  useService: ["@gwenjs/core/system"],
  useWasmModule: ["@gwenjs/core/system"],
};

/**
 * Sources the physics modules own. The pipeline reads no callee of them. A barrel that re-exports
 * one stays terminal, and a star re-export binds only the names listed here.
 */
export const TERMINAL_SOURCES: Readonly<Record<string, readonly string[]>> = {
  "@gwenjs/physics2d": ["defineLayers"],
  "@gwenjs/physics3d": ["defineLayers", "useMeshCollider", "preloadMeshCollider"],
  "@gwenjs/physics-core": ["defineLayers"],
};

/** True when a star re-export of `source` binds `name`. */
export function terminalExports(source: string, name: string): boolean {
  return Object.hasOwn(TERMINAL_SOURCES, source) && (TERMINAL_SOURCES[source] ?? []).includes(name);
}

/** Virtual modules that re-export the auto-import list. Not canonical sources. */
export const VIRTUAL_SOURCES: readonly string[] = ["#gwen", "virtual:gwen/auto-imports"];

export function isVirtualSource(source: string): boolean {
  for (const item of VIRTUAL_SOURCES) {
    if (item === source) return true;
  }
  return false;
}

function knownCallee(name: string): GwenCallee | null {
  for (const item of CALLEE_NAMES) {
    if (item === name) return item;
  }
  return null;
}

/** Callee for an import, or null when the name or the source is not canonical. */
export function calleeFor(source: string, imported: string): GwenCallee | null {
  const name = knownCallee(imported);
  if (name === null) return null;
  const module = engineEntryTarget(source) ?? source;
  for (const item of CANONICAL[name]) {
    if (item === module) return name;
  }
  return null;
}
