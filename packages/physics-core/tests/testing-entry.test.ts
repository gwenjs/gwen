import { createEntityId } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import type { SensorTracker } from "../src/sensor-tracker.js";

const SPECIFIER = "@gwenjs/physics-core/testing";

interface TestingEntry {
  createSensorTracker(): SensorTracker;
}

function isTestingEntry(value: unknown): value is TestingEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    "createSensorTracker" in value &&
    typeof value.createSensorTracker === "function"
  );
}

/** The entry is loaded inside the test, so a missing subpath is an assertion failure, not an import error. */
async function loadTesting(): Promise<TestingEntry | undefined> {
  const loaded: unknown = await import(/* @vite-ignore */ SPECIFIER).catch(() => undefined);
  return isTestingEntry(loaded) ? loaded : undefined;
}

describe("physics-core testing entry", () => {
  it("the testing entry tracks a sensor enter and exit", async () => {
    const testing = await loadTesting();
    const tracker = testing?.createSensorTracker();
    const entity = createEntityId(1, 0);

    expect(tracker?.apply(entity, 3, true)).toEqual({
      changed: true,
      state: { contactCount: 1, isActive: true },
    });
    expect(tracker?.sensors.read(entity, 3)).toEqual({ contactCount: 1, isActive: true });

    expect(tracker?.apply(entity, 3, false)).toEqual({
      changed: true,
      state: { contactCount: 0, isActive: false },
    });
    expect(tracker?.sensors.read(entity, 3)).toEqual({ contactCount: 0, isActive: false });
  });
});
