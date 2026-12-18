/**
 * @gwenjs/core/hmr — no semver guarantee.
 * The Vite hot-reload runtime only. Re-exports, nothing else.
 */

export {
  hotCompareComponent,
  hotReplaceActor,
  hotReplaceLayout,
  hotReplacePlugin,
  hotReplaceScene,
  hotReplaceSystem,
  hotReplaceZone,
} from "./hmr/index";
export type { GwenHotKind, GwenHotReloadReason, GwenHotReport } from "./hmr/index";
