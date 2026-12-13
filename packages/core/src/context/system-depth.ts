/**
 * @file How many system hooks, and plugin update-phase hooks in dev, run now on one engine.
 *
 * `GwenScope` raises it around a hook. The per-entity warning reads it. The key is the real
 * engine object, never the hooks proxy a plugin setup receives.
 *
 * @module
 */

const systemDepths = new WeakMap<object, number>();

/** One system hook, or one plugin update-phase hook, started. */
export function enterSystemDepth(engine: object): void {
  systemDepths.set(engine, (systemDepths.get(engine) ?? 0) + 1);
}

/** Pair of {@link enterSystemDepth}. Extra calls stop at zero. */
export function leaveSystemDepth(engine: object): void {
  const next = (systemDepths.get(engine) ?? 0) - 1;
  if (next <= 0) {
    systemDepths.delete(engine);
    return;
  }
  systemDepths.set(engine, next);
}

/** Hooks running now on `engine`. Zero when none. */
export function systemDepthOf(engine: object): number {
  return systemDepths.get(engine) ?? 0;
}
