/** Heap bytes of the motor and `setEnabled` calls of a 2D `useJoint` handle. Real WASM, Node 22. */
import { afterAll, expect, test } from "vitest";

import { useEntityId } from "#gwen/actor";
import { measureAllocations } from "@gwenjs/core/testing";
import type { UseJointHandle } from "../../src/types/joints";
import { disposeWorlds } from "../../tests/support/build-world";
import { HINGE, openJoints, useBall } from "../../tests/support/joint";

const PASSES = 4000; // Per sample: a velocity motor, a position motor and a `setEnabled` each.
const REPEATS = 15;
const WARMUP_LOOPS = 10;
// One boxed number is 16 B. Node v22.23.2, 12 runs: 0.13 B per handle. Lower from runs only.
const MAX_BYTES_PER_PASS = 4;

// `null` first: each fraction stays one heap value, so the caller boxes none, inlined or not.
const NUMBERS: (number | null)[] = [null];
for (let i = 0; i < PASSES; i++) NUMBERS.push(0.1 + i / 4099);

afterAll(disposeWorlds);

async function bytesPerPass(handle: UseJointHandle): Promise<number> {
  const pass = (value: number | null, at: number): void => {
    if (value === null) return;
    handle.setMotorVelocity(value, value);
    handle.setMotorPosition(value, value, value);
    handle.setEnabled(at % 2 === 0);
  };
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(() => NUMBERS.forEach(pass), {
      warmup: WARMUP_LOOPS,
      ops: PASSES,
    });
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  return samples.sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
}
test("joint control allocates nothing", async () => {
  const w = await openJoints(0);
  const pivot = await w.ball("still");
  const turned = await w.ball("dynamic", [2, 0]);
  const hinge = { ...HINGE, bodyA: pivot };
  const outside = w.join({ ...hinge, bodyB: turned });
  let factory: UseJointHandle | undefined;
  const pool = await w.pooled(
    w.define(() => {
      useBall("dynamic");
      factory = w.useJoint({ ...hinge, bodyB: useEntityId() });
    }),
  );
  const weight = pool.acquire({ at: [2, 0] });
  if (factory === undefined) throw new Error("no joint");
  const measured = [await bytesPerPass(outside), await bytesPerPass(factory)];
  for (const handle of [outside, factory]) {
    // The calls reached the world: 1 rad/s is told last.
    handle.setEnabled(true);
    handle.setMotorVelocity(1, 1000);
  }
  await w.advance(30);
  const angles = [turned, weight].map((id) => Math.atan2(w.y(id), w.x(id)));
  pool.release(weight);
  await w.advance(1);
  measured.push(await bytesPerPass(factory));
  console.log("joint bytes per pass (outside, in a factory, between lives):", measured);
  expect(angles.map((angle) => Math.round(angle * 10) / 10)).toEqual([0.5, 0.5]);
  expect(measured.map((bytes) => Math.max(bytes, MAX_BYTES_PER_PASS))).toEqual(
    measured.map(() => MAX_BYTES_PER_PASS),
  );
});
