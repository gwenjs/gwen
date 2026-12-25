/** What the scene of the collider overlay fixture gives its page. */
import type { GwenEngine } from "@gwenjs/core";

declare global {
  var __overlay: { engine: GwenEngine; drop(): void; cast(): void } | undefined;
}
