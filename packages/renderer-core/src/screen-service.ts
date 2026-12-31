/**
 * @file ScreenService — per-viewport pixel dimensions and world bounds.
 *
 * `ScreenServiceImpl` is created by `gwen:screen` and injected as `'screenService'`.
 * Game code accesses it through `useScreen()`.
 * Plugin authors read it through `engine.inject('screenService')`.
 *
 * The contract type is {@link ScreenInfoStore} in `@gwenjs/schema`, re-exported
 * here as `ScreenService`.
 */

import type {
  IGwenLogger as GwenLogger,
  ScreenInfoStore as ScreenService,
  ViewportBounds,
  ViewportBoundsProvider,
  ViewportPixels,
  ViewportRegion,
  ViewportScreenInfo,
} from "@gwenjs/schema";
import { canvasOf, type LayerManager } from "./layer-manager.js";
import { ScreenErrorCodes } from "./screen-errors.js";
import { scrollBack, writesHeight } from "./screen-size-providers.js";
import type { ViewportManager } from "./viewport-manager.js";

export type {
  ScreenService,
  ViewportBounds,
  ViewportBoundsProvider,
  ViewportPixels,
  ViewportScreenInfo,
};

// ── Internal mutable shape (not exported) ────────────────────────────────────

/** What a development build says of an unknown viewport. */
function adviceOf(id: string, vm: ViewportManager): string {
  const known = [...vm.getAll().keys()].map((v) => `'${v}'`).join(", ");
  return (
    `useScreen('${id}') — viewport '${id}' is not registered in ViewportManager. ` +
    `Known viewports: [${known || "none"}]. ` +
    "Declare it in gwen.config.ts under viewports:{} or check the viewport id for typos."
  );
}

/** Mutable store. Same shape as the readonly {@link ViewportScreenInfo} view. */
interface _MutableInfo {
  pixels: ViewportPixels;
  dpr: number;
  bounds: ViewportBounds | undefined;
}

// ── Implementation ────────────────────────────────────────────────────────────

/** The sides `placeRect` works on: left, top, right, bottom. */
const sides = new Float64Array(4);

/**
 * @internal Write in `out` the pixels of `region` in `page`, at the density of `at`: the one rule of
 * a side, from its own place, rounded once. With a whole density and page size, a side is a whole
 * CSS pixel times the density, so a picture is not scaled. A density of 0 gives 0.
 *
 * A side that is a short decimal drops the error of its float sum before it is in pixels:
 * `0.7 + 0.1` is `0.8`. Another fraction, such as 5/6, is not rounded there, or an exact half pixel
 * would fall under: its error is dropped in pixels.
 *
 * It takes objects, not numbers, and calls no function of its own with one: where V8 does not inline
 * a call, a number that is not whole is boxed on the way in, an allocation a side.
 */
export function placeRect(
  out: { x: number; y: number; width: number; height: number },
  region: ViewportRegion,
  page: { readonly cw: number; readonly ch: number },
  at: { readonly dpr: number },
): void {
  const { dpr } = at;
  const whole = dpr > 0 && Number.isInteger(dpr);
  const kx = whole && Number.isInteger(page.cw) ? dpr : 1;
  const ky = whole && Number.isInteger(page.ch) ? dpr : 1;
  const w = page.cw * (dpr / kx);
  const h = page.ch * (dpr / ky);
  sides[0] = region.x;
  sides[1] = region.y;
  sides[2] = region.x + region.width;
  sides[3] = region.y + region.height;
  for (let i = 0; i < 4; i += 1) {
    const place = sides[i] ?? 0;
    const length = i % 2 === 0 ? w : h;
    const short = Math.round(place * 1e12) / 1e12;
    sides[i] = Math.round(
      Math.abs(short - place) < 1e-15 ? short * length : Math.round(place * length * 1e9) / 1e9,
    );
  }
  out.x = (sides[0] ?? 0) * kx;
  out.y = (sides[1] ?? 0) * ky;
  out.width = (sides[2] ?? 0) * kx - out.x;
  out.height = (sides[3] ?? 0) * ky - out.y;
}

/** Game pixels per page pixel on one axis: 1 for a side of 0, or under 1 px from the one of the game. */
function ratioOf(game: number, side: number): number {
  return game === 0 || side === 0 || Math.abs(side - game) < 1 ? 1 : game / side;
}

/**
 * Whether the height of `root` is one its page wrote: only a `body` can have none. The question
 * writes its style for a moment, so the scroll of the window and of `body` is put back.
 */
function hasHeight(root: HTMLElement): boolean {
  if (root !== root.ownerDocument.body) return true;
  const { scrollX, scrollY } = window;
  const { scrollTop } = root;
  const writes = writesHeight(root);
  if (root.scrollTop !== scrollTop) root.scrollTop = scrollTop;
  scrollBack(scrollX, scrollY);
  return writes;
}

/** The pixels of `useScreen()` are CSS pixels. */
const css = { x: 0, y: 0, width: 0, height: 0 };
const CSS_DENSITY = { dpr: 1 };

/** @internal — created by gwen:screen, not exported directly. */
export class ScreenServiceImpl implements ScreenService {
  private readonly _log: GwenLogger;
  private readonly _vm: ViewportManager;
  private readonly _infos = new Map<string, _MutableInfo>();
  /** The width and height of the page, in CSS pixels. `ScreenInfoStore` does not give them. */
  cw = 0;
  ch = 0;
  private _dpr = 1;
  private _provider: ViewportBoundsProvider | undefined;
  /** The layers of the render host while the game runs: `toGamePoint` measures them. */
  layers: LayerManager | undefined;

  constructor(log: GwenLogger, vm: ViewportManager) {
    this._log = log;
    this._vm = vm;
  }

  registerBoundsProvider(provider: ViewportBoundsProvider): void {
    this._provider = provider;
  }

  hasBoundsProvider(): boolean {
    return this._provider !== undefined;
  }

  computeBoundsFor(viewportId: string, pixelW: number, pixelH: number): ViewportBounds | undefined {
    return this._provider?.compute(viewportId, pixelW, pixelH);
  }

  setContainerSize(width: number, height: number, dpr?: number): void {
    this.cw = width;
    this.ch = height;
    if (dpr !== undefined) this._dpr = dpr;
    for (const [id, info] of this._infos) {
      this._refreshPixels(id, info);
    }
  }

  get devicePixelRatio(): number {
    return this._dpr;
  }

  getOrCreateInfo(viewportId: string): ViewportScreenInfo {
    const existing = this._infos.get(viewportId);
    if (existing) return existing;

    const info: _MutableInfo = {
      pixels: { width: 0, height: 0 },
      dpr: this._dpr,
      bounds: undefined,
    };
    this._refreshPixels(viewportId, info);
    this._infos.set(viewportId, info);
    return info;
  }

  removeViewport(viewportId: string): void {
    this._infos.delete(viewportId);
  }

  computeAllBounds(): void {
    if (!this._provider) return;
    for (const [id, info] of this._infos) {
      const result = this._provider.compute(id, info.pixels.width, info.pixels.height);
      if (result) {
        if (!info.bounds) {
          info.bounds = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
        }
        info.bounds.minX = result.minX;
        info.bounds.maxX = result.maxX;
        info.bounds.minY = result.minY;
        info.bounds.maxY = result.maxY;
      } else {
        info.bounds = undefined;
      }
    }
  }

  toGamePoint(
    clientX: number,
    clientY: number,
    out: { x: number; y: number; scaleX: number; scaleY: number },
  ): void {
    const layers = this.layers;
    const root = layers?.root;
    if (layers === undefined || root === undefined) {
      out.x = clientX;
      out.y = clientY;
      out.scaleX = out.scaleY = 1;
      return;
    }
    const canvas = canvasOf(layers);
    const rect = (canvas ?? root).getBoundingClientRect();
    let { left, top, width, height } = rect;
    if (canvas === undefined) {
      // The padding box, not rounded: `offset` and `client` sides differ by borders and scroll bar.
      left += root.clientLeft;
      top += root.clientTop;
      width = root.clientWidth && width - (root.offsetWidth - root.clientWidth);
      height = root.clientHeight && height - (root.offsetHeight - root.clientHeight);
    }
    const scaleX = ratioOf(this.cw, width);
    let scaleY = ratioOf(this.ch, height);
    if (scaleY !== 1 && canvas === undefined && !hasHeight(root)) scaleY = 1;
    out.x = (clientX - left) * scaleX;
    out.y = (clientY - top) * scaleY;
    out.scaleX = scaleX;
    out.scaleY = scaleY;
  }

  private _refreshPixels(id: string, info: _MutableInfo): void {
    const region = this._vm.get(id)?.region;
    if (!region) {
      if (this.cw > 0 || this.ch > 0) {
        this._log.warn(
          `[${ScreenErrorCodes.ViewportNotFound}] ` +
            (__GWEN_DEV__ ? adviceOf(id, this._vm) : `viewport '${id}' is not registered.`),
        );
      }
      return;
    }
    placeRect(css, region, this, CSS_DENSITY);
    info.pixels.width = css.width;
    info.pixels.height = css.height;
    info.dpr = this._dpr;
  }
}
