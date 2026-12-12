import { expect, it } from "vitest";
import { DeferredReleaseQueue } from "../../src/actor/runtime/pool/release-queue";
import { createEntityId } from "../../src/types/entity";
import type { EntityId } from "../../src/engine/engine-api";

function openQueue(): DeferredReleaseQueue {
  const queue = new DeferredReleaseQueue(4);
  queue.bind(8);
  return queue;
}

it("release queue replaces a queued id by a newer generation", () => {
  const queue = openQueue();
  const older = createEntityId(3, 0);
  const newer = createEntityId(3, 1);
  expect(queue.enqueue(older)).toBe(true);
  expect(queue.enqueue(older)).toBe(false);
  expect(queue.enqueue(newer)).toBe(true);

  const released: EntityId[] = [];
  queue.flush(
    (id) => released.push(id),
    () => {},
  );
  expect(released).toEqual([newer]);
});

it("release queue drops a cancelled id from the flush", () => {
  const queue = openQueue();
  const first = createEntityId(1, 0);
  const second = createEntityId(2, 0);
  queue.enqueue(first);
  queue.enqueue(second);
  queue.cancel(first);

  const released: EntityId[] = [];
  queue.flush(
    (id) => released.push(id),
    () => {},
  );
  expect(released).toEqual([second]);
  expect(queue.enqueue(first)).toBe(true);
});

it("release queue reports a throwing release and drains the batch", () => {
  const queue = openQueue();
  const ids = [createEntityId(1, 0), createEntityId(2, 0), createEntityId(3, 0)];
  for (const id of ids) queue.enqueue(id);

  const boom = new Error("release failed");
  const released: EntityId[] = [];
  const failures: Array<{ error: unknown; id: EntityId }> = [];
  queue.flush(
    (id) => {
      if (id === ids[1]) throw boom;
      released.push(id);
    },
    (error, id) => failures.push({ error, id }),
  );
  expect(released).toEqual([ids[0], ids[2]]);
  expect(failures).toEqual([{ error: boom, id: ids[1] }]);
});
