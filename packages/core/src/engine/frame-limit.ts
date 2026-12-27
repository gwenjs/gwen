import { ENGINE_DEFAULTS } from "@gwenjs/schema";

/** A screen clock jitters: a picture this many ms early is still drawn. */
const JITTER_MS = 0.5;

/** Frame budget in ms. With no limit (`targetFPS: 0`), the budget at 60 pictures a second. */
export function frameBudgetMs(targetFPS: number): number {
  return 1000 / (targetFPS === 0 ? ENGINE_DEFAULTS.targetFPS : targetFPS);
}

/**
 * The `targetFPS` limit of one loop. Both `start()` loops ask it once per screen picture.
 * The first picture is drawn. Then it keeps the rest of the time between two pictures,
 * at most one interval of it.
 * @internal
 */
export class FrameLimit {
  /**
   * The time the last picture counts for. The next one is due one interval later.
   * Before the first one it is infinitely late: that picture is drawn and sets the clock.
   */
  private _at = -Infinity;

  /** True when the screen picture at `now` is drawn. */
  draws(now: number, targetFPS: number): boolean {
    if (targetFPS === 0) return true;
    const interval = 1000 / targetFPS;
    const late = now - this._at - interval;
    if (late < -JITTER_MS) return false;
    // Two intervals late or more (long frame, hidden tab): the debt is dropped, no catch-up run.
    this._at = late >= 2 * interval ? now : Math.max(this._at + interval, now - interval);
    return true;
  }
}
