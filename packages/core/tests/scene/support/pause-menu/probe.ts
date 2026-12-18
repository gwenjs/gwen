/** @file What the pause menu test reads: the pause key and the update counts of the two scenes. */

export const probe = { pressed: false, level: 0, menu: 0 };

/** The game's input read. A press is read once, then it is gone. */
export function pausePressed(): boolean {
  const pressed = probe.pressed;
  probe.pressed = false;
  return pressed;
}
