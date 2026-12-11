/** The body lifecycle and the force accumulator, shared by both dimensions. */

import { describe, expect, it } from "vitest";
import * as api from "../src/index.js";

/** A lifecycle whose create and remove only record their name. */
function lifecycleWithLog() {
  const calls: string[] = [];
  expect(typeof api.BodyLifecycle).toBe("function");
  const lifecycle = new api.BodyLifecycle(
    () => {
      calls.push("create");
    },
    () => {
      calls.push("remove");
    },
  );
  return { lifecycle, calls };
}

/** A lifecycle and an accumulator whose apply records the impulse it gets. */
function accumulatorWithLog() {
  const applied: Array<readonly [number, number, number]> = [];
  expect(typeof api.BodyLifecycle).toBe("function");
  expect(typeof api.ForceAccumulator).toBe("function");
  const lifecycle = new api.BodyLifecycle(
    () => {},
    () => {},
  );
  const force = new api.ForceAccumulator(lifecycle, (x, y, z) => {
    applied.push([x, y, z]);
  });
  return { lifecycle, force, applied };
}

describe("BodyLifecycle", () => {
  it("enable and disable run create and remove once", () => {
    const { lifecycle, calls } = lifecycleWithLog();
    expect(lifecycle.active).toBe(true);
    expect(calls).toEqual(["create"]);

    lifecycle.enable();
    expect(calls).toEqual(["create"]);

    lifecycle.disable();
    lifecycle.disable();
    expect(lifecycle.active).toBe(false);
    expect(calls).toEqual(["create", "remove"]);

    lifecycle.enable();
    lifecycle.enable();
    expect(lifecycle.active).toBe(true);
    expect(calls).toEqual(["create", "remove", "create"]);
  });
});

describe("ForceAccumulator", () => {
  it("flush drops a zero, NaN, Infinity or negative dt and clears", () => {
    for (const dt of [0, Number.NaN, Number.POSITIVE_INFINITY, -0.016]) {
      const { force, applied } = accumulatorWithLog();
      force.add(1, 2, 3);
      force.flush(dt);
      force.flush(0.5);
      expect(applied, `dt ${dt}`).toEqual([]);
    }
    // A finite dt above zero applies the sums times dt, then clears.
    const { force, applied } = accumulatorWithLog();
    force.add(1, 2, 3);
    force.add(1, 2);
    force.flush(0.5);
    force.flush(0.5);
    expect(applied).toEqual([[1, 2, 1.5]]);
  });

  it("add does nothing while inactive", () => {
    const { lifecycle, force, applied } = accumulatorWithLog();
    lifecycle.disable();
    force.add(1, 2, 3);
    lifecycle.enable();
    force.flush(0.5);
    expect(applied).toEqual([]);
    // A force added while active, then flushed while inactive, is dropped and cleared.
    force.add(1, 2, 3);
    lifecycle.disable();
    force.flush(0.5);
    lifecycle.enable();
    force.flush(0.5);
    expect(applied).toEqual([]);
  });
});
