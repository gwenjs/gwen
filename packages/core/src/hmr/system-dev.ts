/**
 * @file The dev side of the system seam: the install list of an engine, the timing record of a
 * system and the readers of a service.
 *
 * @module
 */

import { fillSystemDev } from "../system/runtime/dev-seam.js";
import { dropTiming, timingFor } from "../introspection/timing-store.js";
import { systemInstalls } from "./installs.js";
import { noteServiceReader } from "./service-readers.js";

/** Put the dev side in `defineSystem`. `installDev` calls it. */
export function installSystemDev(): void {
  fillSystemDev({
    track(engine, info) {
      systemInstalls.get(engine).set(info.id, info);
      if (info.scope !== null) info.scope._timing = timingFor(engine, info.id);
    },
    untrack(engine, id) {
      systemInstalls.peek(engine)?.delete(id);
    },
    dropTiming,
    noteServiceReader,
  });
}
