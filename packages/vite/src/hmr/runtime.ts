/**
 * Inert `virtual:gwen/hmr` runtime. The accept unit and the entry import these names.
 * Bodies stay empty until the hot-swap implementation lands.
 */
import type { GwenHotReloadReason } from "@gwenjs/core/internal";

export type ViteHmrCode =
  | "VITE:HMR_NO_BOUNDARY"
  | "VITE:HMR_FILE_LIST_CHANGED"
  | "VITE:HMR_SCENE_SET_CHANGED"
  | "VITE:HMR_ROUTER_CHANGED"
  | "VITE:HMR_COMPONENT_LAYOUT_CHANGED"
  | "VITE:HMR_PLUGIN_IN_USE"
  | "VITE:HMR_ENGINE_NOT_RUNNING"
  | "VITE:HMR_MODULE_CHANGED"
  | "VITE:HMR_CONFIG_CHANGED"
  | "VITE:HMR_WASM_REBUILT";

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

export const RELOAD_KEY = "gwen:hmr-reload";

export function reloadCodeOf(_reason: GwenHotReloadReason): ViteHmrCode {
  return "VITE:HMR_NO_BOUNDARY";
}

export function requestReload(_hot: HotLike, _reload: GwenHmrReload): void {}

export function recordNoBoundary(_path: string | undefined): void {}

export function showStoredReload(): void {}

export function persistReload(_hot: HotLike, _reload: GwenHmrReload): void {}

export async function applyHotUpdate(
  _hot: HotLike,
  _prev: Record<string, readonly [string, unknown]>,
  _next: Record<string, unknown> | undefined,
): Promise<void> {}

export async function applyPluginUpdate(
  _hot: HotLike,
  _engine: unknown,
  _prev: readonly (() => { readonly name: string })[],
  _next: readonly (() => { readonly name: string })[] | undefined,
): Promise<void> {}
