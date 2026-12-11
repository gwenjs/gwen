/**
 * Body lifecycle and force flush, shared by both dimensions. Fields only: a call or a frame
 * allocates nothing. A dimension supplies how a body is created and removed, and what an impulse is.
 */

/**
 * The active flag of one body and its enable/disable skeleton. The body is created at
 * construction, so the lifecycle starts active. A second `enable()` or `disable()` does nothing.
 */
export class BodyLifecycle {
  private _active = true;

  /**
   * @param create - Runs now, and on each `enable()` of an inactive body.
   * @param remove - Runs on each `disable()` of an active body.
   */
  constructor(
    private readonly create: () => void,
    private readonly remove: () => void,
  ) {
    create();
  }

  /** Whether the body exists. */
  get active(): boolean {
    return this._active;
  }

  enable(): void {
    if (this._active) return;
    this.create();
    this._active = true;
  }

  disable(): void {
    if (!this._active) return;
    this.remove();
    this._active = false;
  }
}

/**
 * The continuous forces of one body, summed over a frame and applied once as force times `dt`.
 * `add` does nothing while the body is inactive. A 2D body adds with no `z`.
 */
export class ForceAccumulator {
  private x = 0;
  private y = 0;
  private z = 0;

  /**
   * @param body - Only its `active` flag is read.
   * @param apply - Applies one impulse. It must not keep its arguments.
   */
  constructor(
    private readonly body: { readonly active: boolean },
    private readonly apply: (x: number, y: number, z: number) => void,
  ) {}

  add(x: number, y: number, z = 0): void {
    if (!this.body.active) return;
    this.x += x;
    this.y += y;
    this.z += z;
  }

  /** Applies the sums times `dt` for a finite `dt` above zero on an active body. Always clears. */
  flush(dt: number): void {
    const usable = this.body.active && Number.isFinite(dt) && dt > 0;
    if (usable && (this.x !== 0 || this.y !== 0 || this.z !== 0)) {
      this.apply(this.x * dt, this.y * dt, this.z * dt);
    }
    this.x = 0;
    this.y = 0;
    this.z = 0;
  }
}
