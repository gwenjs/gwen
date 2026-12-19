// Plain JS on purpose: a JS caller reaches `useCamera`, `addCameraShake` and `setCameraClock` with a
// `clock` the type refuses, and the check must answer with its own error.
/** Hands `value` back, typed `never` by the `.d.ts`. */
export function invalidClock(value) {
  return value;
}
