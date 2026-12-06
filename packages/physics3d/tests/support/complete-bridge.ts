const NO_DISABLED_SLOTS = new Uint32Array();

/**
 * Adds the three exports setup and the frame drain call unconditionally.
 * A mock that already defines one keeps its own. An omitted one is a no-op,
 * so a kept test reaches the path it asserts.
 */
export function withSetupExports<T extends object>(
  bridge: T,
): T & {
  physics3d_set_quality: (preset: number) => void;
  physics3d_set_event_coalescing: (enabled: boolean) => void;
  physics3d_take_disabled_slots: () => Uint32Array;
} {
  return {
    physics3d_set_quality: () => undefined,
    physics3d_set_event_coalescing: () => undefined,
    physics3d_take_disabled_slots: () => NO_DISABLED_SLOTS,
    ...bridge,
  };
}
