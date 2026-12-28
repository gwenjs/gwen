/**
 * A new actor is drawn at its own pose or not at all: actors, scenes and holds on the real WASM.
 * Each test compares every picture read in `engine:render` to a literal.
 */
import { entityIndex } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";

import { defineScene, onEnter } from "#gwen/scene";
import { openRig, type Dim, type Rig } from "../fixtures/first-pose-rig";
import { runScenes } from "../fixtures/scene-driver/index";

/** Physics rate and picture rate of a row. A physics rate of 0 is the variable step. */
type Rate = "60/60" | "60/144" | "0/60" | "0/144";

interface Row {
  readonly id: string;
  readonly dim: Dim;
  readonly hz: number;
  readonly fps: number;
  readonly rate: Rate;
}

const RATES = [
  { hz: 60, fps: 60, rate: "60/60" },
  { hz: 60, fps: 144, rate: "60/144" },
  { hz: 0, fps: 60, rate: "0/60" },
  { hz: 0, fps: 144, rate: "0/144" },
] as const;

const MATRIX: Row[] = (["2d", "3d"] as const).flatMap((dim) =>
  RATES.map((rates) => ({ id: `${dim} ${rates.rate}`, dim, ...rates })),
);

/** The rows of the boundary tests: pictures at 60 Hz. */
const AT_60 = MATRIX.filter((row) => row.fps === 60);

/** The export `has` calls: the one WASM call the probe of the reads must see. */
const NODE_EXPORT = { "2d": "has_entity_transform", "3d": "transform3d_has" } as const;

/** A list of pictures from runs: `[3, "9,9"]` is three pictures that read `9,9`. */
function runs(...list: (readonly [number, string])[]): string[] {
  return list.flatMap(([count, picture]) => Array.from({ length: count }, () => picture));
}

/** An actor that stays at (7, 7), followed under `by` once a first step has run. */
async function bystander(rig: Rig): Promise<void> {
  const id = rig.spawn(7, 7);
  await rig.frames(3);
  rig.follow("by", id);
}

/** Pictures of the mover at each `x`, the written actor at `written`. */
function moving(written: string, ...xs: number[]): string[] {
  return xs.map((x) => `${x},0 ${written}`);
}

/** Five pictures before the hold, a run of five that stays through its four, six after it. */
const HOLD_PICTURES: Record<Rate, string[]> = {
  "60/60": [
    ...moving("5,5", 2, 3, 4, 5, 6),
    ...runs([5, "7,0 5,5"]),
    ...moving("5,5", 8),
    ...moving("8,5", 9, 10, 11, 12, 13),
  ],
  "60/144": [
    ...moving("5,5", 0, 0.083, 0.5, 0.917, 1.333),
    ...runs([5, "1.75,0 5,5"]),
    ...moving("5.5,5", 2.167),
    ...moving("6.75,5", 2.583),
    ...moving("8,5", 3, 3.417, 3.833, 4.25),
  ],
  "0/60": [
    ...moving("5,5", 3, 4, 5, 6, 7),
    ...runs([5, "8,0 5,5"]),
    ...moving("8,5", 9, 10, 11, 12, 13, 14),
  ],
  "0/144": [
    ...moving("5,5", 1.25, 1.667, 2.083, 2.5, 2.917),
    ...runs([5, "3.333,0 5,5"]),
    ...moving("8,5", 3.75, 4.167, 4.583, 5, 5.417, 5.833),
  ],
};

async function withRig(row: Row, body: (rig: Rig) => Promise<void>): Promise<void> {
  const rig = await openRig(row.dim, row.hz, row.fps);
  try {
    await body(rig);
  } finally {
    await rig.dispose();
  }
}

function deferred(): { promise: Promise<void>; resolve(): void } {
  let resolve = (): void => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Draw an actor at (9, 9), then replace it in one update with `spawn`, followed under `a`. */
async function swap(rig: Rig, spawn: () => ReturnType<Rig["spawn"]>) {
  const dead = rig.spawn(9, 9);
  await rig.frames(3);
  rig.follow("a", dead);
  await rig.frames(6);
  let born: ReturnType<Rig["spawn"]> | undefined;
  await rig.inUpdate(() => {
    rig.despawn(dead);
    born = spawn();
    rig.follow("a", born);
  });
  if (born === undefined) throw new Error("nothing was spawned");
  expect(entityIndex(born), "same slot").toBe(entityIndex(dead));
}

describe("first pose of a new actor", () => {
  it.each(MATRIX)("never the dead place: $id", async (row) => {
    await withRig(row, async (rig) => {
      await swap(rig, () => rig.spawn(3, 2));
      await rig.frames(4);
      expect(rig.pictures).toEqual(
        row.rate === "60/144"
          ? runs([6, "9,9"], [3, "none"], [2, "3,2"])
          : runs([6, "9,9"], [1, "none"], [4, "3,2"]),
      );
    });
  });

  it.each(MATRIX)("dead slot with no node: $id", async (row) => {
    await withRig(row, async (rig) => {
      await swap(rig, () => rig.spawnBare());
      await rig.frames(12);
      expect(rig.pictures).toEqual(runs([6, "9,9"], [13, "none"]));
    });
  });

  it.each(MATRIX)("modal onEnter spawn is drawn: $id", async (row) => {
    await withRig(row, async (rig) => {
      const level = defineScene("Level", () => {});
      const pause = defineScene(
        "Pause",
        () => {
          onEnter(() => rig.follow("a", rig.spawn(3, 2)));
        },
        { overlay: "modal" },
      );
      await runScenes(rig.engine, [level, pause], "Level");
      await rig.frames(3);
      await rig.navigator().push("Pause");
      await rig.frames(4);
      expect(rig.pictures).toEqual(runs([4, "3,2"]));
      expect(rig.engine.time.simulationPaused, "the overlay is open").toBe(true);
    });
  });

  it.each(MATRIX)("async onEnter spawn is drawn: $id", async (row) => {
    await withRig(row, async (rig) => {
      const spawned = deferred();
      const gate = deferred();
      const level = defineScene("Level", () => {});
      const next = defineScene("Next", () => {
        onEnter(async () => {
          rig.follow("a", rig.spawn(3, 2));
          spawned.resolve();
          await gate.promise;
        });
      });
      await runScenes(rig.engine, [level, next], "Level");
      await bystander(rig);
      await rig.frames(6);
      const move = rig.navigator().push("Next");
      await spawned.promise;
      await rig.frames(6);
      expect(rig.engine.time.simulationPaused, "held while onEnter waits").toBe(true);
      gate.resolve();
      await move;
      await rig.frames(4);
      expect(rig.pictures).toEqual(runs([6, "7,7"], [10, "7,7 3,2"]));
    });
  });

  it.each(MATRIX)("hold keeps poses, no jump: $id", async (row) => {
    await withRig(row, async (rig) => {
      const mover = rig.spawn(0, 0, { speed: 60 });
      const written = rig.spawn(5, 5);
      await rig.frames(3);
      rig.follow("moving", mover);
      rig.follow("written", written);
      await rig.frames(6);
      const release = rig.engine.time.holdSimulation("menu");
      rig.move(written, 8, 5);
      await rig.frames(4);
      release();
      await rig.frames(6);
      expect(rig.pictures).toEqual(HOLD_PICTURES[row.rate]);
      expect(rig.clock.slice(6, 10), "no step in the hold").toEqual([0, 0, 0, 0]);
    });
  });

  it.each(MATRIX)("moved in its hold, stays put: $id", async (row) => {
    await withRig(row, async (rig) => {
      await bystander(rig);
      // At 60/144, this count leaves no step due on the first frame after the release.
      await rig.frames(5);
      const release = rig.engine.time.holdSimulation("menu");
      const born = rig.spawn(3, 2);
      rig.follow("a", born);
      await rig.frames(2);
      rig.move(born, 6, 6);
      await rig.frames(3);
      release();
      await rig.frames(6);
      expect(rig.pictures).toEqual(
        row.rate === "60/144"
          ? runs([5, "7,7"], [6, "7,7 3,2"], [5, "7,7 6,6"])
          : runs([5, "7,7"], [5, "7,7 3,2"], [6, "7,7 6,6"]),
      );
    });
  });

  it.each(MATRIX)("spawn in update under hold: $id", async (row) => {
    await withRig(row, async (rig) => {
      await bystander(rig);
      await rig.frames(6);
      rig.engine.time.holdSimulation("menu");
      await rig.frames(1);
      await rig.inUpdate(() => rig.follow("a", rig.spawn(3, 2)));
      await rig.frames(3);
      expect(rig.pictures).toEqual(runs([7, "7,7"], [1, "7,7 none"], [3, "7,7 3,2"]));
    });
  });

  it.each(AT_60)("slot reused twice: $id", async (row) => {
    await withRig(row, async (rig) => {
      await swap(rig, () => {
        const middle = rig.spawn(5, 5);
        rig.despawn(middle);
        const last = rig.spawn(3, 2);
        expect(entityIndex(last), "same slot twice").toBe(entityIndex(middle));
        return last;
      });
      await rig.frames(4);
      expect(rig.pictures).toEqual(runs([6, "9,9"], [1, "none"], [4, "3,2"]));
    });
  });

  it.each(AT_60)("new parent and child: $id", async (row) => {
    await withRig(row, async (rig) => {
      await bystander(rig);
      await rig.frames(3);
      rig.engine.time.holdSimulation("menu");
      await rig.frames(1);
      const parent = rig.spawn(3, 2);
      rig.follow("parent", parent);
      rig.follow("child", rig.spawn(1, 1, { parent }));
      await rig.frames(3);
      expect(rig.pictures).toEqual(runs([4, "7,7"], [3, "7,7 3,2 4,3"]));
    });
  });

  it.each(AT_60)("hold ends with the spawn: $id", async (row) => {
    await withRig(row, async (rig) => {
      const dead = rig.spawn(9, 9);
      await rig.frames(3);
      rig.follow("a", dead);
      await rig.frames(3);
      const release = rig.engine.time.holdSimulation("menu");
      await rig.frames(2);
      await rig.inUpdate(() => {
        rig.despawn(dead);
        const born = rig.spawn(3, 2);
        expect(entityIndex(born), "same slot").toBe(entityIndex(dead));
        rig.follow("a", born);
        release();
      });
      await rig.frames(3);
      expect(rig.pictures).toEqual(runs([5, "9,9"], [1, "none"], [3, "3,2"]));
    });
  });

  it.each(AT_60)("born and destroyed held: $id", async (row) => {
    await withRig(row, async (rig) => {
      await bystander(rig);
      await rig.frames(3);
      rig.engine.time.holdSimulation("menu");
      await rig.frames(1);
      const first = rig.spawn(9, 9);
      rig.follow("a", first);
      await rig.frames(2);
      rig.despawn(first);
      await rig.frames(2);
      await rig.inUpdate(() => {
        const next = rig.spawn(3, 2);
        expect(entityIndex(next), "same slot").toBe(entityIndex(first));
        rig.follow("a", next);
      });
      await rig.frames(3);
      expect(rig.pictures).toEqual(
        runs([4, "7,7"], [2, "7,7 9,9"], [3, "7,7 none"], [3, "7,7 3,2"]),
      );
    });
  });

  it.each(AT_60)("two engines stay apart: $id", async (row) => {
    await withRig(row, async (rig) => {
      await withRig(row, async (other) => {
        const still = other.spawn(9, 9);
        await other.frames(3);
        other.follow("a", still);
        await other.frames(6);
        await swap(rig, () => rig.spawn(3, 2));
        await rig.frames(3);
        await other.frames(4);
        expect(rig.pictures).toEqual(runs([6, "9,9"], [1, "none"], [3, "3,2"]));
        expect(other.pictures).toEqual(runs([10, "9,9"]));
      });
    });
  });

  it.each(AT_60)("held reads call no WASM: $id", async (row) => {
    await withRig(row, async (rig) => {
      rig.engine.time.holdSimulation("menu");
      await rig.frames(1);
      const id = rig.spawn(3, 2);
      rig.follow("a", id);
      const probe = rig.probeExports();
      const calls: string[] = [];
      try {
        rig.wrapReads({
          before: probe.reset,
          after: () => calls.push(Object.keys(probe.counts).join()),
        });
        await rig.frames(3);
        probe.reset();
        expect(rig.has(id), "positive control").toBe(true);
        expect(Object.keys(probe.counts)).toEqual(["is_alive", NODE_EXPORT[row.dim]]);
      } finally {
        probe.restore();
      }
      expect(rig.pictures).toEqual(runs([3, "3,2"]));
      expect(calls, "WASM calls of the reads").toEqual(["", "", ""]);
    });
  });
});
