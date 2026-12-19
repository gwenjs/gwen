/** @file `startScenes` and `SceneManifestRegistry` are public on `@gwenjs/core/testing`. */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { startScenes as bootstrapStartScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter, useScenes } from "../../src/scene-entry.js";
import * as entry from "../../src/testing.js";
import type { RealEngineHandle } from "../../src/testing/create-real-engine.js";

const coreDir = fileURLToPath(new URL("../../", import.meta.url));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The `values` and `types` names of `./testing` in the public API snapshot. */
function testingBlock(): { values: unknown; types: unknown } {
  const snapshot: unknown = JSON.parse(readFileSync(`${coreDir}public-api.snap.json`, "utf8"));
  const block = isRecord(snapshot) ? new Map(Object.entries(snapshot)).get("./testing") : undefined;
  if (!isRecord(block)) throw new Error("./testing is missing from public-api.snap.json");
  return { values: block.values, types: block.types };
}

/** Start a real engine on scene `A`, with the scenes `A` and `B`; `log` gets each entered name. */
async function startOnA(handles: RealEngineHandle[], log: string[]): Promise<RealEngineHandle> {
  const handle = await entry.createRealEngine({ variant: "light", maxEntities: 4 });
  handles.push(handle);
  await handle.advance(1, 0.1);
  const A = defineScene("A", () => {
    onEnter(() => void log.push("A"));
  });
  const B = defineScene("B", () => {
    onEnter(() => void log.push("B"));
  });
  await entry.startScenes(
    handle.engine,
    (registry) => {
      registry.register(A);
      registry.register(B);
    },
    "A",
  );
  return handle;
}

describe("the testing entry and startScenes", () => {
  it("the testing entry exports the startScenes of the bootstrap entry", () => {
    expect(entry.startScenes).toBe(bootstrapStartScenes);
  });

  it("startScenes from the testing entry replaces A with B on two separate engines", async () => {
    const handles: RealEngineHandle[] = [];
    try {
      expect(typeof entry.startScenes).toBe("function");
      const firstLog: string[] = [];
      const secondLog: string[] = [];
      const first = await startOnA(handles, firstLog);
      const second = await startOnA(handles, secondLog);
      await first.engine.run(() => useScenes().replace("B"));
      expect(firstLog).toEqual(["A", "B"]);
      expect(first.engine.inject("scenes").current).toBe("B");
      expect(secondLog).toEqual(["A"]);
      expect(second.engine.inject("scenes").current).toBe("A");
    } finally {
      for (const handle of handles) await handle.dispose();
    }
  });

  it("the snapshot of ./testing lists startScenes and SceneManifestRegistry", () => {
    const { values, types } = testingBlock();
    expect(values).toContain("startScenes");
    expect(types).toContain("SceneManifestRegistry");
  });
});
