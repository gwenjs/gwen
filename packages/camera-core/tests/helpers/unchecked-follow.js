// Plain JS on purpose: a JS caller reaches `setCameraFollow` with options its type refuses, and
// the verb must throw its own error. TypeScript would reject this call.
import { setCameraFollow } from "../../src/engine-verbs";

/** Calls `setCameraFollow(engine, cameraId, targetId, opts)` with options of any shape. */
export function setCameraFollowUnchecked(engine, cameraId, targetId, opts) {
  setCameraFollow(engine, cameraId, targetId, opts);
}
