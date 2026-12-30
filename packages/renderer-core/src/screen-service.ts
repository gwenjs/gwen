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
  ViewportScreenInfo,
} from "@gwenjs/schema";
import { ScreenErrorCodes } from "./screen-errors.js";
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

/**
 * @internal The pixel of the side at `place`, a fraction of a page of `size` CSS pixels, at density
 * `dpr`. The error of a sum of floats goes first: `0.7 + 0.1` and `0.8` are one side. With a whole
 * `dpr` and `size`, it is a whole CSS pixel times `dpr`, so a picture is not scaled.
 */
export function pixelSide(place: number, size: number, dpr: number): number {
  const at = Math.round(place * 1e12) / 1e12;
  return Number.isInteger(dpr) && Number.isInteger(size)
    ? Math.round(at * size) * dpr
    : Math.round(at * size * dpr);
}

/** @internal — created by gwen:screen, not exported directly. */
export class ScreenServiceImpl implements ScreenService {
  private readonly _log: GwenLogger;
  private readonly _vm: ViewportManager;
  private readonly _infos = new Map<string, _MutableInfo>();
  /** The page in CSS pixels, for `writeViewportRect`: `ScreenInfoStore` does not give it. */
  pageWidth = 0;
  pageHeight = 0;
  private _dpr = 1;
  private _provider: ViewportBoundsProvider | undefined;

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
    this.pageWidth = width;
    this.pageHeight = height;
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

  private _refreshPixels(id: string, info: _MutableInfo): void {
    const region = this._vm.get(id)?.region;
    if (!region) {
      if (this.pageWidth > 0 || this.pageHeight > 0) {
        this._log.warn(
          `[${ScreenErrorCodes.ViewportNotFound}] ` +
            (__GWEN_DEV__ ? adviceOf(id, this._vm) : `viewport '${id}' is not registered.`),
        );
      }
      return;
    }
    // The distance between the two rounded sides, in CSS pixels.
    const { x, y, width, height } = region;
    info.pixels.width = pixelSide(x + width, this.pageWidth, 1) - pixelSide(x, this.pageWidth, 1);
    info.pixels.height =
      pixelSide(y + height, this.pageHeight, 1) - pixelSide(y, this.pageHeight, 1);
    info.dpr = this._dpr;
  }
}
