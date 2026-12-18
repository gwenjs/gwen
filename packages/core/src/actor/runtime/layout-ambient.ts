/** @file The slot a host fills so the layouts made during its setup chunk and report their load. */

/** What a host gives the layouts created while it sets up: a default chunk size, and a load tracker. */
export interface LayoutAmbient {
  /** Chunk size of a layout that names none. `undefined` keeps the one-pass load. */
  readonly chunkSize: number | undefined;
  /** Receives the load of every non-lazy layout created meanwhile. */
  track(loading: Promise<void>): void;
  /** Read on each chunk step: true defers the step to a later frame. Absent: never deferred. */
  readonly held?: () => boolean;
}

/** Set by a host around its setup. `null` everywhere else. */
export const layoutAmbient: { current: LayoutAmbient | null } = { current: null };
