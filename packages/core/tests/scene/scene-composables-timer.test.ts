/** @file Dev: `useTimer` called outside any scope while a scene is current warns once per engine. */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { useTimer } from "../../src/system/index.js";
import { boot, manifestOf, plainScenes, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const TEXT = '[scene] useTimer() was called outside any scope while scene "Level" is current';

/** An engine that keeps what the logger got. */
async function logged(): Promise<{ engine: GwenEngine; warned: () => string[] }> {
  const entries: GwenLogEntry[] = [];
  const engine = await boot({
    logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
  });
  const warned = (): string[] =>
    entries.filter((entry) => entry.level === "warn").map((entry) => entry.message);
  return { engine, warned };
}

describe.runIf(__GWEN_DEV__)("useTimer outside any scope", () => {
  it("useTimer outside any scope warns once in a scene", async () => {
    const first = await logged();
    const second = await logged();
    await startScenes(first.engine, manifestOf(...plainScenes("Level")), "Level");
    await startScenes(second.engine, manifestOf(...plainScenes("Level")), "Level");

    const quiet = await logged();
    await startScenes(quiet.engine, manifestOf(...plainScenes("Level")), undefined);
    quiet.engine.run(() => useTimer(1, () => {}));

    first.engine.run(() => useTimer(1, () => {}));
    const once = first.warned();
    first.engine.run(() => useTimer(1, () => {}));
    const twice = first.warned();
    second.engine.run(() => useTimer(1, () => {}));

    expect({ once, twice, other: second.warned(), noScene: quiet.warned() }).toEqual({
      once: [TEXT],
      twice: [TEXT],
      other: [TEXT],
      noScene: [],
    });
  });
});
