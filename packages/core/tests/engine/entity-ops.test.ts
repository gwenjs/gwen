/**
 * The deferred op queue of an engine, tested through its own public functions.
 */

import { describe, expect, it } from "vitest";
import { Types, defineComponent } from "../../src/schema";
import {
  EntityOpQueue,
  OP_ADD,
  OP_BULK_SPAWN,
  OP_CALLBACK,
  OP_CREATE,
  OP_DESTROY,
  OP_DORMANT,
  OP_REMOVE,
  type EntityOpApplier,
} from "../../src/engine/entity-op-queue";

const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

interface Recorder {
  log: string[];
  applier: EntityOpApplier;
}

/** An applier that writes one line per call. `over` replaces single methods. */
function recorder(over: Partial<EntityOpApplier> = {}): Recorder {
  const log: string[] = [];
  const applier: EntityOpApplier = {
    applyCreate: (index, generation) => {
      log.push(`create ${index}/${generation}`);
    },
    applyDestroy: (index, generation) => {
      log.push(`destroy ${index}/${generation}`);
      return undefined;
    },
    applyAdd: (index, generation, typeId, def, data) => {
      log.push(`add ${index}/${generation} t${typeId} ${def.name} ${JSON.stringify(data)}`);
    },
    applyRemove: (index, generation, typeId) => {
      log.push(`remove ${index}/${generation} t${typeId}`);
    },
    applyDormant: (index, generation, dormant) => {
      log.push(`dormant ${index}/${generation} ${dormant}`);
    },
    applyBulkSpawn: (positions, rotations, indices, generations) => {
      log.push(
        `bulk ${[...positions]} | ${[...rotations]} | ${[...indices]} | ${[...generations]}`,
      );
    },
    ...over,
  };
  return { log, applier };
}

describe("EntityOpQueue", () => {
  it("push past capacity keeps nine ops", () => {
    const queue = new EntityOpQueue();
    const run = (): void => {};
    expect(queue.push(OP_CREATE, 1, 0, 0, 0)).toBe(0);
    expect(queue.pushAdd(Position, { x: 1 }, 1, 0, 10)).toBe(1);
    expect(queue.push(OP_REMOVE, 1, 0, 10, 0)).toBe(2);
    expect(queue.push(OP_DESTROY, 1, 0, 0, 0)).toBe(3);
    expect(queue.push(OP_DORMANT, 2, 0, 0, 1)).toBe(4);
    expect(
      queue.pushBulkSpawn(
        new Float32Array([1, 2]),
        new Float32Array([3]),
        new Uint32Array([5]),
        new Uint32Array([6]),
      ),
    ).toBe(5);
    expect(queue.pushCallback(run)).toBe(6);
    expect(queue.push(OP_CREATE, 7, 0, 0, 0)).toBe(7);
    // The eighth op filled the first capacity. This one grows every column.
    expect(queue.pushAdd(Position, { y: 9 }, 7, 0, 10)).toBe(8);

    expect(queue.count).toBe(9);
    const kinds: number[] = [];
    for (let slot = 0; slot < 9; slot += 1) kinds.push(queue.kindAt(slot));
    expect(kinds).toEqual([
      OP_CREATE,
      OP_ADD,
      OP_REMOVE,
      OP_DESTROY,
      OP_DORMANT,
      OP_BULK_SPAWN,
      OP_CALLBACK,
      OP_CREATE,
      OP_ADD,
    ]);
    expect(queue.addDataAt(1)).toEqual({ x: 1 });
    expect(queue.addDataAt(8)).toEqual({ y: 9 });
    expect(queue.callbackAt(6)).toBe(run);
    expect(queue.bulkAt(5)?.indices).toEqual(new Uint32Array([5]));
  });

  it("latestComponentOp returns the newest op and counts each link", () => {
    const queue = new EntityOpQueue();
    queue.push(OP_CREATE, 3, 1, 0, 0); // slot 0
    queue.pushAdd(Position, { x: 1 }, 3, 1, 10); // slot 1
    queue.pushAdd(Position, { x: 2 }, 3, 1, 11); // slot 2
    queue.push(OP_REMOVE, 3, 1, 10, 0); // slot 3
    expect(queue.compares).toBe(0);

    expect(queue.latestComponentOp(3, 1, 10)).toBe(3);
    expect(queue.compares).toBe(1);
    expect(queue.latestComponentOp(3, 1, 11)).toBe(2);
    expect(queue.compares).toBe(3);
    // Type 12 walks remove, add, add, and the create: four links, no match.
    expect(queue.latestComponentOp(3, 1, 12)).toBe(-1);
    expect(queue.compares).toBe(7);
    // Another generation walks the same four links.
    expect(queue.latestComponentOp(3, 2, 10)).toBe(-1);
    expect(queue.compares).toBe(11);
    // Another index has no op.
    expect(queue.latestComponentOp(9, 1, 10)).toBe(-1);
    expect(queue.compares).toBe(11);

    queue.push(OP_DESTROY, 3, 1, 0, 0); // slot 4
    // A destroy matches every type of its generation.
    expect(queue.latestComponentOp(3, 1, 12)).toBe(4);
    expect(queue.compares).toBe(12);
    // A destroy of generation 1 does not match generation 2: five links walked.
    expect(queue.latestComponentOp(3, 2, 10)).toBe(-1);
    expect(queue.compares).toBe(17);
  });

  it("bulk, callback and dormancy ops add no compare", () => {
    const queue = new EntityOpQueue();
    queue.pushBulkSpawn(
      new Float32Array([1, 2]),
      new Float32Array([0]),
      new Uint32Array([0]),
      new Uint32Array([1]),
    );
    queue.pushCallback(() => {});
    queue.push(OP_DORMANT, 0, 1, 0, 1);
    expect(queue.latestComponentOp(0, 1, 5)).toBe(-1);
    expect(queue.compares).toBe(0);

    queue.pushAdd(Position, {}, 0, 1, 6);
    queue.pushCallback(() => {});
    queue.push(OP_DORMANT, 0, 1, 0, 0);
    // Only the add is linked for index 0.
    expect(queue.latestComponentOp(0, 1, 5)).toBe(-1);
    expect(queue.compares).toBe(1);
    expect(queue.latestComponentOp(0, 1, 6)).toBe(3);
    expect(queue.compares).toBe(2);
  });

  it("clear keeps compares and releases the payloads", () => {
    const queue = new EntityOpQueue();
    const add = queue.pushAdd(Position, { x: 1 }, 2, 1, 10);
    const bulk = queue.pushBulkSpawn(
      new Float32Array([1, 2]),
      new Float32Array([0]),
      new Uint32Array([3]),
      new Uint32Array([1]),
    );
    const callback = queue.pushCallback(() => {});
    queue.push(OP_CREATE, 2, 1, 0, 0);
    expect(queue.latestComponentOp(2, 1, 10)).toBe(add);
    const compares = queue.compares;
    expect(compares).toBeGreaterThan(0);

    queue.clear();

    expect(queue.count).toBe(0);
    expect(queue.compares).toBe(compares);
    expect(queue.addDataAt(add)).toBeNull();
    expect(queue.bulkAt(bulk)).toBeNull();
    expect(queue.callbackAt(callback)).toBeUndefined();
    expect(queue.latestComponentOp(2, 1, 10)).toBe(-1);
    expect(queue.compares).toBe(compares);
    expect(queue.structural).toBe(false);
    expect(queue.push(OP_CREATE, 2, 1, 0, 0)).toBe(0);
  });

  it("patchAddData merges into the queued data", () => {
    const queue = new EntityOpQueue();
    const source = { x: 1, y: 2 };
    const slot = queue.pushAdd(Position, source, 1, 0, 10);
    source.x = 99;
    expect(queue.addDataAt(slot)).toEqual({ x: 1, y: 2 });

    queue.patchAddData(slot, Object.assign(Object.create({ inherited: 1 }), { y: 5, z: 7 }));
    expect(queue.addDataAt(slot)).toEqual({ x: 1, y: 5, z: 7 });

    const create = queue.push(OP_CREATE, 2, 0, 0, 0);
    queue.patchAddData(create, { a: 1 });
    expect(queue.addDataAt(create)).toEqual({ a: 1 });
  });

  it("flush applies the ops in push order", () => {
    const queue = new EntityOpQueue();
    const { log, applier } = recorder();
    queue.push(OP_CREATE, 1, 0, 0, 0);
    queue.pushAdd(Position, { x: 4 }, 1, 0, 10);
    queue.push(OP_REMOVE, 1, 0, 11, 0);
    queue.push(OP_DORMANT, 1, 0, 0, 1);
    queue.pushBulkSpawn(
      new Float32Array([1, 2]),
      new Float32Array([3]),
      new Uint32Array([5]),
      new Uint32Array([6]),
    );
    queue.pushCallback(() => {
      log.push("callback");
    });
    queue.push(OP_DESTROY, 1, 0, 0, 0);
    expect(queue.structural).toBe(true);

    queue.flush(applier);

    expect(log).toEqual([
      "create 1/0",
      'add 1/0 t10 Position {"x":4}',
      "remove 1/0 t11",
      "dormant 1/0 true",
      "bulk 1,2 | 3 | 5 | 6",
      "callback",
      "destroy 1/0",
    ]);

    // A queue of dormancy ops alone calls applyDormant once per op, with its flag.
    const dormant = new EntityOpQueue();
    const second = recorder();
    dormant.push(OP_DORMANT, 4, 2, 0, 1);
    dormant.push(OP_DORMANT, 5, 3, 0, 0);
    expect(dormant.structural).toBe(false);
    dormant.flush(second.applier);
    expect(second.log).toEqual(["dormant 4/2 true", "dormant 5/3 false"]);
  });

  it("flush collects a callback throw and a destroy result", () => {
    const callbackError = new Error("callback failed");
    const hookError = new Error("destroy hook failed");

    const one = new EntityOpQueue();
    const first = recorder();
    one.pushCallback(() => {
      throw callbackError;
    });
    one.push(OP_CREATE, 1, 0, 0, 0);
    let caught: unknown;
    try {
      one.flush(first.applier);
    } catch (error) {
      caught = error;
    }
    // One failure is rethrown as is, and the op behind it still ran.
    expect(caught).toBe(callbackError);
    expect(first.log).toEqual(["create 1/0"]);

    const two = new EntityOpQueue();
    const second = recorder({
      applyDestroy: (index, generation) => {
        second.log.push(`destroy ${index}/${generation}`);
        return hookError;
      },
    });
    two.push(OP_DESTROY, 2, 0, 0, 0);
    two.pushCallback(() => {
      throw callbackError;
    });
    two.push(OP_CREATE, 3, 0, 0, 0);
    caught = undefined;
    try {
      two.flush(second.applier);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught instanceof Error ? caught.message : "").toBe("Several deferred ops failed");
    expect(caught instanceof Error && "errors" in caught ? caught.errors : undefined).toEqual([
      hookError,
      callbackError,
    ]);
    expect(second.log).toEqual(["destroy 2/0", "create 3/0"]);

    const lone = new EntityOpQueue();
    const third = recorder({ applyDestroy: () => hookError });
    lone.push(OP_DESTROY, 4, 0, 0, 0);
    caught = undefined;
    try {
      lone.flush(third.applier);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(hookError);
  });

  it("a throwing applyCreate stops the flush", () => {
    const queue = new EntityOpQueue();
    const failure = new Error("create failed");
    const { log, applier } = recorder({
      applyCreate: (index) => {
        log.push(`create ${index}`);
        if (index === 2) throw failure;
      },
    });
    queue.push(OP_CREATE, 1, 0, 0, 0);
    queue.push(OP_CREATE, 2, 0, 0, 0);
    queue.pushCallback(() => {
      log.push("callback");
    });
    queue.push(OP_DESTROY, 1, 0, 0, 0);

    let caught: unknown;
    try {
      queue.flush(applier);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBe(failure);
    expect(log).toEqual(["create 1", "create 2"]);
  });

  it("an op pushed during flush runs in the same flush", () => {
    const queue = new EntityOpQueue();
    const { log, applier } = recorder({
      applyCreate: (index) => {
        log.push(`create ${index}`);
        if (index !== 0) return;
        // Ten pushes take the queue from two ops to twelve, past the first capacity.
        for (let next = 10; next < 20; next += 1) queue.push(OP_CREATE, next, 0, 0, 0);
        queue.pushAdd(Position, { x: 3 }, 10, 0, 7);
        queue.pushCallback(() => {
          log.push("callback");
        });
      },
    });
    queue.push(OP_CREATE, 0, 0, 0, 0);
    queue.push(OP_CREATE, 1, 0, 0, 0);

    queue.flush(applier);

    const pushed = Array.from({ length: 10 }, (_, offset) => `create ${10 + offset}`);
    expect(log).toEqual([
      "create 0",
      "create 1",
      ...pushed,
      'add 10/0 t7 Position {"x":3}',
      "callback",
    ]);
  });

  it("two queues keep separate ops", () => {
    const left = new EntityOpQueue();
    const right = new EntityOpQueue();
    left.push(OP_CREATE, 1, 0, 0, 0);
    left.pushAdd(Position, { x: 1 }, 1, 0, 10);
    right.push(OP_CREATE, 1, 0, 0, 0);
    expect(left.latestComponentOp(1, 0, 10)).toBe(1);
    expect(left.compares).toBe(1);
    expect(right.compares).toBe(0);
    expect(right.count).toBe(1);

    const leftRun = recorder();
    const rightRun = recorder();
    left.flush(leftRun.applier);
    right.flush(rightRun.applier);
    expect(leftRun.log).toEqual(["create 1/0", 'add 1/0 t10 Position {"x":1}']);
    expect(rightRun.log).toEqual(["create 1/0"]);

    left.clear();
    expect(left.count).toBe(0);
    expect(right.count).toBe(1);
    expect(right.latestComponentOp(1, 0, 10)).toBe(-1);
    expect(right.compares).toBe(1);
  });
});
