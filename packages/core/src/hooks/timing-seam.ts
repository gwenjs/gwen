/**
 * @file Seam between the hook bus (kernel) and the per-system timing of the dev layer.
 *
 * A system scope reads {@link SystemTiming} through `ScopedHookable._timing` and times a handler
 * through {@link timingSeam}. The default runs the handler untimed. The dev layer fills the slot
 * with `fillTimingSeam` when `installDev` runs. Nothing here reads the clock.
 *
 * @module
 */

/** Per-engine flag and counters the frame loop writes. */
export interface FrameMeter {
  /** True while a pass runs with the engine's `instrument` flag set. */
  on: boolean;
  /** Bumped by each pass. A record whose `pass` differs starts from zero. */
  pass: number;
  /** The `lastRunFrame` value of the current pass. */
  frame: number;
  /**
   * The clock, handed over by the frame loop. `performance.now()` stays in
   * `engine-loop.ts`. The timing code never reads the clock itself.
   */
  now: () => number;
}

/** What one system measured in its latest pass. */
export interface SystemTiming {
  readonly meter: FrameMeter;
  /** Pass this record currently describes. `0` means it has never run. */
  pass: number;
  /** `lastRunFrame` for `pass`. */
  frame: number;
  beforeUpdate: number;
  update: number;
  afterUpdate: number;
  render: number;
}

/** A hook handler, called with up to four arguments. */
export type TimedFire = (...args: unknown[]) => unknown;

/** Call `fire` with the arguments that are set, up to four. */
export function callHandler(
  fire: TimedFire,
  a: unknown,
  b: unknown,
  c: unknown,
  d: unknown,
): unknown {
  if (d !== undefined) return fire(a, b, c, d);
  if (c !== undefined) return fire(a, b, c);
  if (b !== undefined) return fire(a, b);
  if (a !== undefined) return fire(a);
  return fire();
}

/** What the hook bus asks of the timing side. */
export interface TimingSeam {
  /**
   * Run one handler and add the time of its synchronous part to `timing`.
   * The default runs it untimed.
   */
  fireTimed(
    hook: string,
    timing: SystemTiming,
    fire: TimedFire,
    a: unknown,
    b: unknown,
    c: unknown,
    d: unknown,
  ): unknown;
}

const untimed: TimingSeam = {
  fireTimed: (_hook, _timing, fire, a, b, c, d) => callHandler(fire, a, b, c, d),
};

let current: TimingSeam = untimed;

/** The timing side now in place. */
export function timingSeam(): TimingSeam {
  return current;
}

/** Put the dev side in place. `installDev` calls it. */
export function fillTimingSeam(next: TimingSeam): void {
  current = next;
}
