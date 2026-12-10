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
 * Sources the physics modules own. The pipeline reads no callee of them: the physics units resolve
 * their own imports. A barrel that re-exports one stays terminal, and a star re-export binds only
 * the names listed here, so `export * from "@gwenjs/physics2d"` still binds `defineLayers`.
 */
export const TERMINAL_SOURCES: Readonly<Record<string, readonly string[]>> = {
  "@gwenjs/physics2d": ["defineLayers"],
  "@gwenjs/physics3d": ["defineLayers", "useMeshCollider", "preloadMeshCollider"],
  "@gwenjs/physics-core": ["defineLayers"],
};

/** True when `source` is one of the terminal physics sources. */
export function isTerminalPhysicsSource(source: string): boolean {
  return Object.hasOwn(TERMINAL_SOURCES, source);
}

/** True when a star re-export of `source` binds `name`. */
export function terminalExports(source: string, name: string): boolean {
  if (!isTerminalPhysicsSource(source)) return false;
  for (const item of TERMINAL_SOURCES[source] ?? []) {
    if (item === name) return true;
  }
  return false;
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
  for (const item of CANONICAL[name]) {
    if (item === source) return name;
  }
  return null;
}
