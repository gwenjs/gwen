/** @file The style of a text of `useHudText`, the same for every renderer. */

/**
 * The sheet of a HUD text, for a `<style>` element. The element of the text must carry
 * `data-gwen-hud`. `:where` weighs nothing: one simple rule of the game wins, in any sheet.
 */
export const HUD_TEXT_STYLE: string =
  ":where([data-gwen-hud]){font:22px monospace;white-space:pre;color:#fff;" +
  "text-shadow:1px 1px #000,-1px -1px #000,1px -1px #000,-1px 1px #000,0 0 3px #000}";
