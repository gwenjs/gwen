// @generated
export const RendererErrorCodes = {
  /** A renderer name is already registered. */
  ALREADY_REGISTERED: "RENDERER:ALREADY_REGISTERED",
  /** `contractVersion` does not match `RENDERER_CONTRACT_VERSION`. */
  CONTRACT_VERSION: "RENDERER:CONTRACT_VERSION",
  /** A layer name is not declared on the renderer. */
  UNKNOWN_LAYER: "RENDERER:UNKNOWN_LAYER",
  /** A surface layer shares its order with another layer. */
  LAYER_ORDER_CONFLICT: "RENDERER:LAYER_ORDER_CONFLICT",
  /** A renderer declared zero layers. */
  MISSING_LAYER: "RENDERER:MISSING_LAYER",
  /** A surface renderer does not declare exactly one world layer. */
  SURFACE_INVALID: "RENDERER:SURFACE_INVALID",
  /** No active camera was found for the viewport. */
  UNAVAILABLE_CAMERA: "RENDERER:UNAVAILABLE_CAMERA",
  /** `screenToWorld` was called with a perspective camera. */
  SCREEN_TO_WORLD_PERSPECTIVE: "RENDERER:SCREEN_TO_WORLD_PERSPECTIVE",
  /** A renderer's `mount()` threw. The render host reported it on `engine.errors`, unregistered that renderer and mounted the others. A thrown `GwenError` keeps its own code. */
  MOUNT_FAILED: "RENDERER:MOUNT_FAILED",
  /** A renderer service failed `runConformanceTests`, `runSurfaceConformance` or `runSurfacePluginConformance`. */
  CONFORMANCE_FAILED: "RENDERER:CONFORMANCE_FAILED",
  /** `pictureOf` could not load a picture: a wrong url, a file that is not a picture, or a server of another origin that does not allow the game. Or it refused an SVG with no size that cannot be read or repaired, or a picture whose size is 0. */
  IMAGE_LOAD_FAILED: "RENDERER:IMAGE_LOAD_FAILED",
  /** `checkHexColor` was given a text that is not a hex colour. Thrown in development only. */
  COLOR_INVALID: "RENDERER:COLOR_INVALID",
  /** `checkLook` was given a wrong number in a look: `NaN` or `Infinity`, a side of `frame` or of `repeat` that is 0 or negative, or a negative `w` or `h` of a picture. Thrown in development only. */
  LOOK_INVALID: "RENDERER:LOOK_INVALID",
  /** `getTileGridFault` found a fault in a map of tiles, or in the size of its picture: in development only. Or a map has too many tiles for the graphics card: a renderer with this limit (three.js) tells it, in production too, and nothing of this map is drawn. */
  TILES_INVALID: "RENDERER:TILES_INVALID",
  /** The browser gave no 2D canvas to draw a backdrop on. */
  CANVAS_UNAVAILABLE: "RENDERER:CANVAS_UNAVAILABLE",
} as const;

export const ScreenErrorCodes = {
  /** `ResizeObserver` is missing and no `sizeProvider` was set. */
  ResizeObserverNotAvailable: "RENDERER:SCREEN_RESIZE_OBSERVER_NOT_AVAILABLE",
  /** The viewport id is not registered. */
  ViewportNotFound: "RENDERER:SCREEN_VIEWPORT_NOT_FOUND",
} as const;

export const ENGINE_CODES = [] as const;
