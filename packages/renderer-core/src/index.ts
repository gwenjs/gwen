/**
 * @file Public API for `@gwenjs/renderer-core`.
 *
 * Import types and utilities from this entry point in renderer plugins and game code.
 * Import the testing utility from `@gwenjs/renderer-core/testing`.
 *
 * @example
 * ```ts
 * import {
 *   RENDERER_CONTRACT_VERSION,
 *   type RendererService,
 *   type LayerDef,
 *   type HTMLHandle,
 *   RendererErrorCodes,
 *   RendererAlreadyRegisteredError,
 * } from '@gwenjs/renderer-core'
 * ```
 */

// Contract types
export {
  RENDERER_CONTRACT_VERSION,
  type RendererKind,
  type RendererService,
  type SurfaceRendererService,
  type RenderView,
  type LayerDef,
  type HTMLHandle,
} from "./types.js";

export { writeCameraViews } from "./write-camera-views.js";
export { writeViewportRect } from "./write-viewport-rect.js";
export { readCameraPose, type CameraPose } from "./camera-history.js";
export { screenToRay } from "./screen-to-ray.js";
export { screenToWorld } from "./screen-to-world.js";

// Stats types and factory
export type {
  RendererLayerStats,
  RendererRendererStats,
  RendererStats,
  RendererStatsCollector,
} from "./stats.js";

// LayerManager itself is intentionally not exported. RenderHostPlugin (gwen:viewports)
// creates the shared instance. Plugin authors register on it with
// engine.inject('layerManager').register(service); the host mounts and unmounts.
export { RenderHostPlugin } from "./render-host-plugin.js";
export type { RenderHostOptions } from "./render-host-plugin.js";

// defineRendererService
export {
  defineRendererService,
  type RendererServiceDef,
  type RendererMountContext,
  type RendererFlushContext,
  type ManagedRendererService,
  type RendererServiceInstance,
} from "./define-renderer-service.js";

// Errors
export {
  RendererErrorCodes,
  type RendererErrorCode,
  RendererAlreadyRegisteredError,
  RendererContractVersionError,
  EmptyLayersError,
  SurfaceInvalidError,
  LayerOrderConflictError,
  UnknownLayerError,
  UnavailableCameraError,
  ScreenToWorldPerspectiveError,
} from "./errors.js";

// ── Camera and viewport types ────────────────────────────────────────────────
export type {
  WorldTransform,
  CameraProjection,
  ViewportRegion,
  ViewportContext,
  CameraState,
} from "./camera-types.js";

// ── CameraManager ────────────────────────────────────────────────────────────
export type { CameraManager } from "./camera-manager.js";
export { useCameraManager } from "./use-camera-manager.js";

// ── ViewportManager ──────────────────────────────────────────────────────────
export type { ViewportManager } from "./viewport-manager.js";
export { useViewportManager } from "./use-viewport-manager.js";
export { useLayerParallax } from "./use-layer-parallax.js";
export { useVeil } from "./use-veil.js";
export type { SceneVeil, SceneVeilOptions } from "./use-veil.js";
export { useOwnerVisibility } from "./use-owner-visibility.js";
export { HUD_TEXT_STYLE } from "./hud-text-style.js";

// ── Save storage ─────────────────────────────────────────────────────────────
export { indexedDbStorage } from "./indexed-db-storage.js";

// ── What a renderer of pixels needs ──────────────────────────────────────────
export { forgetPicture, pictureOf, type Picture } from "./picture-of.js";
export { isSvgPicture } from "./svg-size.js";
export { getPictureName } from "./picture-name.js";
export { checkHexColor } from "./check-hex-color.js";
export { checkLook } from "./check-look.js";
export { createCanvasBox, type CanvasBox } from "./canvas-box.js";
export { createCanvasWatch, type CanvasWatch } from "./canvas-watch.js";
export {
  writeBackdropOrigin,
  getBackdropEdge,
  writeBackdropCells,
  type BackdropView,
  type BackdropCells,
} from "./backdrop.js";
export { getTileGridFault, getBackdropTile, type TilePicture } from "./backdrop-tiles.js";
export {
  createBackdropPainter,
  type Backdrop,
  type BackdropCell,
  type BackdropGrid,
  type BackdropPainter,
} from "./backdrop-painter.js";

// ── ScreenPlugin ─────────────────────────────────────────────────────────────
export {
  ScreenErrorCodes,
  type ScreenErrorCode,
  ScreenResizeObserverError,
  ScreenViewportNotFoundError,
} from "./screen-errors.js";

export type { ScreenSizeProvider } from "./screen-size-providers.js";
export { BrowserSizeProvider, StaticSizeProvider } from "./screen-size-providers.js";

export type {
  ViewportPixels,
  ViewportBounds,
  ViewportScreenInfo,
  ViewportBoundsProvider,
  ScreenService,
} from "./screen-service.js";

export { ScreenPlugin } from "./screen-plugin.js";
export type { ScreenPluginOptions } from "./screen-plugin.js";
export { useScreen } from "./use-screen.js";

// cameraManager, viewportManager, layerManager, screenService and the
// viewport:* hooks are declared on GwenProvides / GwenRuntimeHooks in
// @gwenjs/schema. This package re-exports the same types.
