import { describe, expect, it } from "vitest";
import {
  DT,
  ModelA,
  ModelB,
  ModelC,
  REFERENCE_FRAMES,
  STORAGE_REFERENCE_SCENE,
  TodayModel,
  runFrame,
  type StorageModel,
} from "../bench/storage-models/models";

const floats = new Float32Array(1);
const words = new Uint32Array(floats.buffer);

function bits(value: number): number {
  floats[0] = value;
  return words[0] ?? 0;
}

/** Names of the fields that differ between two models at one entity. */
function mismatches(left: StorageModel, right: StorageModel, entity: number): string[] {
  const found: string[] = [];
  const leftPos = left.position(entity);
  const rightPos = right.position(entity);
  if (bits(leftPos[0]) !== bits(rightPos[0])) found.push(`position.x ${entity}`);
  if (bits(leftPos[1]) !== bits(rightPos[1])) found.push(`position.y ${entity}`);
  const leftVel = left.velocity(entity);
  const rightVel = right.velocity(entity);
  if (bits(leftVel[0]) !== bits(rightVel[0])) found.push(`velocity.vx ${entity}`);
  if (bits(leftVel[1]) !== bits(rightVel[1])) found.push(`velocity.vy ${entity}`);
  const leftHealth = left.health(entity);
  const rightHealth = right.health(entity);
  if ((leftHealth === undefined) !== (rightHealth === undefined)) {
    found.push(`health presence ${entity}`);
  } else if (leftHealth && rightHealth) {
    if (bits(leftHealth[0]) !== bits(rightHealth[0])) found.push(`health.current ${entity}`);
    if (bits(leftHealth[1]) !== bits(rightHealth[1])) found.push(`health.max ${entity}`);
  }
  if (left.hasEnemy(entity) !== right.hasEnemy(entity)) found.push(`enemy ${entity}`);
  return found;
}

describe("storage model equivalence", () => {
  for (const count of STORAGE_REFERENCE_SCENE) {
    it(`A, B and C match after 60 frames at E=${count}`, () => {
      const packed = new ModelA(count);
      const sparse = new ModelB(count);
      const chunked = new ModelC(count);
      expect(packed.heapBytes()).toBeGreaterThan(0);
      expect(sparse.heapBytes()).toBeGreaterThan(0);
      expect(chunked.heapBytes()).toBeGreaterThan(0);
      for (let frame = 0; frame < REFERENCE_FRAMES; frame++) {
        runFrame(packed, frame, DT);
        runFrame(sparse, frame, DT);
        runFrame(chunked, frame, DT);
      }
      const found: string[] = [];
      for (let entity = 0; entity < count; entity++) {
        found.push(...mismatches(packed, sparse, entity), ...mismatches(packed, chunked, entity));
      }
      expect(found).toEqual([]);
    });
  }

  it("runs the reference scene on a real engine and stops it", async () => {
    const today = await TodayModel.build(1_000);
    try {
      const before = today.position(1);
      for (let frame = 0; frame < REFERENCE_FRAMES; frame++) runFrame(today, frame, 1 / 60);
      expect(today.position(1)[0]).not.toBe(before[0]);
      expect(today.heapBytes()).toBeGreaterThan(0);
    } finally {
      await today.stop();
    }
  });
});
