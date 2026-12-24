/**
 * The rows of the engine entry table: the id a plugin package writes, and the core module it
 * stands for. A plain module with no import, so Node, Playwright and `vitest.aliases.ts` load it
 * as it is. `canonical.ts` exports it as `ENGINE_ENTRIES`.
 */
export const ENGINE_ENTRY_ROWS: readonly { readonly id: string; readonly target: string }[] = [
  { id: "#gwen/core", target: "@gwenjs/core" },
  { id: "#gwen/bridge", target: "@gwenjs/core/bridge" },
  { id: "#gwen/system", target: "@gwenjs/core/system" },
  { id: "#gwen/actor", target: "@gwenjs/core/actor" },
  { id: "#gwen/scene", target: "@gwenjs/core/scene" },
  { id: "#gwen/tween", target: "@gwenjs/core/tween" },
  { id: "#gwen/zone", target: "@gwenjs/core/zone" },
  { id: "#gwen/store", target: "@gwenjs/core/store" },
];
