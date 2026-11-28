/**
 * Inert accept-code unit. Registered by `gwen:hmr` on serve; it edits nothing yet.
 */
import type { GwenSourceTransform } from "../pipeline/types.js";

export function hmrAccept(_options: { skip?: (id: string) => boolean } = {}): GwenSourceTransform {
  return { name: "gwen:hmr-accept", run: () => [] };
}
