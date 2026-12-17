import type { GwenPluginEngine, SceneOverlayKind } from "@gwenjs/schema";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

declare const engine: GwenPluginEngine;

export const checks: [boolean, boolean] = [false, false];

engine.hooks.hook("scene:stack", (_stack, entries) => {
  const frozen = entries[0]?.options.freezeCoveredUi;
  const overlay = entries[0]?.options.overlay;
  const freezeCheck: Equal<typeof frozen, boolean | undefined> = true;
  const overlayCheck: Equal<typeof overlay, SceneOverlayKind | undefined> = true;
  checks[0] = freezeCheck;
  checks[1] = overlayCheck;
});
