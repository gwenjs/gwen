import type { Plugin } from "vite";

/**
 * `gwen()` builds its plugins with the Vite copy resolved by `@gwenjs/vite`.
 * This package resolves another copy, so the two `Plugin` types are not the same.
 *
 * @param plugin - A plugin from that other Vite copy.
 * @returns The same plugin, typed as this package's Vite `Plugin`.
 */
export function localVitePlugin<T extends { readonly name: string }>(plugin: T): Plugin {
  return plugin as Plugin; // boundary: @gwenjs/vite resolves a different vite copy
}
