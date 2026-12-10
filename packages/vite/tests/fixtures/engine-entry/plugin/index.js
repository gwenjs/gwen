// Built output of a plugin package: it names the engine through `#gwen/*` and declares no
// `imports` field and no dependency on core.
import { defineSystem, onUpdate } from "#gwen/system";
import { useEngine } from "#gwen/core";

export const seen = { counter: 0, engines: [] };

export const entrySystem = defineSystem("engine-entry-fixture", () => {
  onUpdate(() => {
    seen.counter += 1;
    seen.engines.push(useEngine());
  });
});
