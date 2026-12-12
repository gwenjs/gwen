/**
 * @file Per-system handler timing. Dev only: every use sits under `if (__GWEN_DEV__)`.
 *
 * The frame loop writes one `FrameMeter` per engine from its `instrument`
 * flag. The `ScopedHookable` wrapper reads that meter. It never reads `debug`.
 *
 * `frame` is the `frameCount` the pass completes as. A step stores
 * `frameCount + 1`. A display frame with no step stores the current
 * `frameCount`, and one that already stepped adds its render time to the last
 * step's record. A new pass replaces the four phase sums. Handlers of one
 * phase add. A throw still records the synchronous part. An isolated system
 * keeps reading 0 ms with a current `lastRunFrame`.
 *
 * The types of the meter and the record live in `hooks/timing-seam.ts`, next to the hook bus
 * that reads them.
 *
 * @module
 */

import {
  callHandler,
  fillTimingSeam,
  type SystemTiming,
  type TimedFire,
} from "../hooks/timing-seam.js";

/** A new pass replaces the four sums. The same pass adds. */
function add(timing: SystemTiming, hook: string, ms: number): void {
  const meter = timing.meter;
  if (timing.pass !== meter.pass) {
    timing.pass = meter.pass;
    timing.frame = meter.frame;
    timing.beforeUpdate = 0;
    timing.update = 0;
    timing.afterUpdate = 0;
    timing.render = 0;
  }
  if (hook === "engine:before-update") timing.beforeUpdate += ms;
  else if (hook === "engine:update") timing.update += ms;
  else if (hook === "engine:after-update") timing.afterUpdate += ms;
  else timing.render += ms;
}

/**
 * Run one handler and add the time of its synchronous part to `timing`, also
 * when it throws. The wrapper calls this for every hook while
 * `timing.meter.on` is true. Only the four frame phases are timed. Any other
 * hook runs untimed.
 */
export function fireTimed(
  hook: string,
  timing: SystemTiming,
  fire: TimedFire,
  a: unknown,
  b: unknown,
  c: unknown,
  d: unknown,
): unknown {
  if (
    hook !== "engine:before-update" &&
    hook !== "engine:update" &&
    hook !== "engine:after-update" &&
    hook !== "engine:render"
  ) {
    return callHandler(fire, a, b, c, d);
  }
  const t0 = timing.meter.now();
  try {
    return callHandler(fire, a, b, c, d);
  } finally {
    add(timing, hook, timing.meter.now() - t0);
  }
}

/** Put {@link fireTimed} in the hook bus. `installDev` calls it. */
export function installTiming(): void {
  fillTimingSeam({ fireTimed });
}
