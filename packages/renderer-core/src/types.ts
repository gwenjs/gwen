/**
 * @file Composable handles for the GWEN renderer plugin system.
 *
 * The renderer contract (`RendererService`, `LayerDef`, `RenderView`, and the
 * contract version) lives in `@gwenjs/schema` and is re-exported here.
 * The handle below is what a composable returns.
 *
 * @see {@link RendererService} — the interface each renderer plugin implements
 * @see {@link HTMLHandle} — returned by useHTML()
 */

export { RENDERER_CONTRACT_VERSION } from "@gwenjs/schema";
export type {
  LayerDef,
  RenderView,
  RendererKind,
  RendererService,
  SurfaceRendererService,
} from "@gwenjs/schema";

// ─── Composable handle ───────────────────────────────────────────────────────

/**
 * Handle returned by `useHTML()`. Manages a DOM subtree tied to one entity.
 */
export interface HTMLHandle {
  /**
   * Mount a React/Preact/Solid element, an HTML template string, or a plain HTMLElement
   * into this handle's container. Replaces any existing content.
   */
  mount(content: unknown): void;
  /**
   * Pass updated props to the mounted component. The renderer decides how to apply them
   * (re-render, attribute update, etc.). No-op if nothing is mounted.
   */
  update(props: Record<string, unknown>): void;
  /** Show or hide the container without unmounting. @default true */
  setVisible(visible: boolean): void;
  /**
   * Project world-space coordinates to screen-space and position the container.
   * Only meaningful on `coordinate: 'world'` layers.
   * @param x - World X coordinate.
   * @param y - World Y coordinate.
   */
  syncWorldPosition(x: number, y: number): void;
  /** Unmount the component and remove DOM nodes. Must be called in onDestroy(). */
  unmount(): void;
}
