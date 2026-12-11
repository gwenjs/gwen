/**
 * Body lifecycle and force flush, shared by both dimensions.
 *
 * A dimension supplies how a body is created and removed, and what an impulse is. Both classes
 * hold fields only: a call or a frame allocates nothing.
 */

/**
 * The active flag of one body, and the enable and disable skeleton around it.
 *
 * The body is created at construction, so the lifecycle starts active. `enable()` creates the
 * body only when inactive and `disable()` removes it only when active: a second call does nothing.
 */
export class BodyLifecycle {
  private _active = true;

  /**
   * @param create - Creates the body. Runs once now, and again on each `enable()` of an inactive body.
   * @param remove - Removes the body. Runs on each `disable()` of an active body.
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

  /** Creates the body when inactive. Does nothing when active. */
  enable(): void {
    if (this._active) return;
    this.create();
    this._active = true;
  }

  /** Removes the body when active. Does nothing when inactive. */
  disable(): void {
    if (!this._active) return;
    this.remove();
    this._active = false;
  }
}

/**
 * The continuous forces of one body, summed over a frame and applied once as force times `dt`.
 *
 * `add` does nothing while the body is inactive. `flush` applies only for a finite `dt` above
 * zero on an active body, and always clears. A 2D body adds with no `z` and ignores the third
 * component of the impulse.
 */
export class ForceAccumulator {
  private x = 0;
  private y = 0;
  private z = 0;

  /**
   * @param body - The body the forces belong to. Only its `active` flag is read.
   * @param apply - Applies one impulse, in the dimension's own way. It must not keep its arguments.
   */
  constructor(
    private readonly body: { readonly active: boolean },
    private readonly apply: (x: number, y: number, z: number) => void,
  ) {}

  /** Adds a force to this frame's sums. Does nothing while the body is inactive. */
  add(x: number, y: number, z = 0): void {
    if (!this.body.active) return;
    this.x += x;
    this.y += y;
    this.z += z;
  }

  /** Applies the sums times `dt` when `dt` is finite and above zero and the body is active. Always clears. */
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
