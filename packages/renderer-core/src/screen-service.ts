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

/** @internal The pixels from the side at `start` to the side at `start + length`, on either axis. */
export function pixelSpan(start: number, length: number, size: number, dpr: number): number {
  return pixelSide(start + length, size, dpr) - pixelSide(start, size, dpr);
}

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
    info.pixels.width = pixelSpan(region.x, region.width, this.cw, 1);
    info.pixels.height = pixelSpan(region.y, region.height, this.ch, 1);
    info.dpr = this._dpr;
  }
}
