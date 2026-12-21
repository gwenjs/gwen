/**
 * Scene extension map enriched by `.gwen/gwen.d.ts`.
 *
 * Before prepare: open index signature accepts any plugin key.
 * After prepare: extended with each plugin's scene extension schema.
 */
export interface GwenSceneExtensions {
  [key: string]: unknown;
}

/**
 * UI extension map enriched by `.gwen/gwen.d.ts`.
 *
 * Before prepare: open index signature accepts any plugin key.
 * After prepare: extended with each plugin's UI extension schema.
 */
export interface GwenUIExtensions {
  [key: string]: unknown;
}
