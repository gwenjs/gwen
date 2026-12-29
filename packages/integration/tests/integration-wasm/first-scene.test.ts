/**
 * The first picture of a scene: its actors are drawn at their place, also when no step ran since
 * the change. Scenes on the real WASM; a picture is what `engine:render` reads.
 */
import { createEngine } from "@gwenjs/core/node";
import { createRealEngine } from "@gwenjs/core/testing";
import { Physics2DPlugin, useBoxCollider, useKinematicBody } from "@gwenjs/physics2d";
import {
  Physics3DPlugin,
  useBoxCollider as useBoxCollider3D,
  useDynamicBody,
} from "@gwenjs/physics3d";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  onReset,
  useActorPool,
  useEntityId,
  useTransform,
  useTransform3D,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { defineScene, onEnter, onExit } from "#gwen/scene";
import { openRig, type Dim, type Rig } from "../fixtures/first-pose-rig";
import { runScenes } from "../fixtures/scene-driver/index";

const DIMS = ["2d", "3d"] as const;

const RATES = [
  { hz: 60, fps: 60, rate: "60/60" },
  { hz: 60, fps: 144, rate: "60/144" },
  { hz: 0, fps: 60, rate: "0/60" },
  { hz: 0, fps: 144, rate: "0/144" },
] as const;

type Rate = (typeof RATES)[number]["rate"];

/** A component, so a pool release puts its actor to sleep. */
const Marker = defineComponent({
  name: "FirstSceneMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

/** A list of pictures from runs: `[3, "9,9"]` is three pictures that read `9,9`. */
function runs(...list: (readonly [number, string])[]): string[] {
  return list.flatMap(([count, picture]) => Array.from({ length: count }, () => picture));
}

async function withRig(
  dim: Dim,
  hz: number,
  fps: number,
  body: (rig: Rig) => Promise<void>,
): Promise<void> {
  const rig = await openRig(dim, hz, fps);
  try {
    await body(rig);
  } finally {
    await rig.dispose();
  }
}

/** Advance to a frame that ran a step: at 60 steps and 144 pictures, the next one has none. */
async function afterStep(rig: Rig, hz: number): Promise<void> {
  await rig.frames(1);
  while (hz > 0 && rig.engine.frame.steps === 0) await rig.frames(1);
}

/** A scene that draws one actor at `(x, 2)`, followed under `eye`. */
function hero(rig: Rig, name: string, x: number, eye = "hero") {
  return defineScene(name, () => {
    let id: EntityId;
    onEnter(() => {
      id = rig.spawn(x, 2);
      rig.follow(eye, id);
    });
    onExit(() => rig.despawn(id));
  });
}

/** The pictures from the change on: how the move is asked, and the `menu` hold around it. */
type Ask = "update" | "between" | "held before" | "held after";

async function replaced(rig: Rig, hz: number, ask: Ask): Promise<string[]> {
  await runScenes(rig.engine, [hero(rig, "Meadow", 1), hero(rig, "Cave", 9)], "Meadow");
  const keeper = rig.spawn(0, 7, { speed: 60 });
  await rig.frames(3);
  rig.follow("keeper", keeper);
  await rig.frames(3);
  await afterStep(rig, hz);
  const start = rig.pictures.length - 2;
  let release = ask === "held before" ? rig.engine.time.holdSimulation("menu") : undefined;
  if (ask === "update") {
    let moved: Promise<unknown> | undefined;
    await rig.inUpdate(() => void (moved = rig.navigator().replace("Cave")));
    await moved;
  } else {
    await rig.navigator().replace("Cave");
  }
  if (ask === "held after") release = rig.engine.time.holdSimulation("menu");
  const from = rig.pictures.length;
  await rig.frames(3);
  release?.();
  await rig.frames(3);
  return [`steps ${hz > 0 ? rig.clock[from] : "-"}`, ...rig.pictures.slice(start)];
}

/** The keeper at each `x`: before the change `hero` is at the place of Meadow, then of Cave. */
function drawn(steps: number | "-", before: number[], after: number[]): string[] {
  const at = (hero: number) => (x: number) => `${hero},2 ${x},7`;
  return [`steps ${steps}`, ...before.map(at(1)), ...after.map(at(9))];
}

const REPLACED: Record<Rate, Record<"update" | "between" | "held", string[]>> = {
  "60/60": {
    update: drawn(1, [4, 5, 6], [7, 8, 9, 10, 11, 12]),
    between: drawn(1, [4, 5], [6, 7, 8, 9, 10, 11]),
    held: drawn(0, [4, 5], [5, 5, 5, 6, 7, 8]),
  },
  "60/144": {
    update: drawn(0, [0.917, 1.333, 1.75, 2.167], [2.583, 3, 3.417, 3.833, 4.25, 4.667]),
    between: drawn(0, [0.917, 1.333], [1.75, 2.167, 2.583, 3, 3.417, 3.833]),
    held: drawn(0, [0.917, 1.333], [1.333, 1.333, 1.333, 1.75, 2.167, 2.583]),
  },
  "0/60": {
    update: drawn("-", [5, 6, 7], [8, 9, 10, 11, 12, 13]),
    between: drawn("-", [5, 6], [7, 8, 9, 10, 11, 12]),
    held: drawn("-", [5, 6], [6, 6, 6, 7, 8, 9]),
  },
  "0/144": {
    update: drawn("-", [2.083, 2.5, 2.917], [3.333, 3.75, 4.167, 4.583, 5, 5.417]),
    between: drawn("-", [2.083, 2.5], [2.917, 3.333, 3.75, 4.167, 4.583, 5]),
    held: drawn("-", [2.083, 2.5], [2.5, 2.5, 2.5, 2.917, 3.333, 3.75]),
  },
};

/** The keeper at each `x`, after `left` and before `right`. */
function around(left: string, xs: number[], right: string): string[] {
  return xs.map((x) => `${left} ${x},7 ${right}`);
}

/**
 * One picture before each change and three after it. The kept `hero` was drawn: its `onEnter` move
 * shows after the next step, as it does with no scene change.
 */
const MOVES: Record<string, string[]> = {
  overlay: ["1,2 1.333,7", ...around("1,2", [1.75, 2.167, 2.583], "5,5")],
  close: ["1,2 4.25,7 5,5", ...around("1,2", [4.667, 5.083, 5.5], "none")],
  push: ["1,2 7.167,7 none", ...around("1,2", [7.583, 8, 8.417], "none 9,2")],
  "back to the kept": [
    "1,2 10.083,7 none 9,2",
    ...around("1,2", [10.5, 10.917], "none none 6,2"),
    "2,2 11.333,7 none none 6,2",
  ],
  "push rolled back": around("4,2", [13.417, 13.833, 14.25, 14.667], "none none 6,2"),
  replace: [
    "4,2 16.333,7 none none 6,2",
    ...around("none", [16.75, 17.167, 17.583], "none 9,2 none"),
  ],
  "replace rolled back": around("none", [19.25, 19.667, 20.083, 20.5], "none 9,2 none"),
};

/** An actor below the changes, then each way into a scene, read from the move on. */
async function moves(rig: Rig): Promise<Record<string, string[]>> {
  let kept: EntityId | undefined;
  const level = defineScene(
    "Level",
    () => {
      let id: EntityId;
      onEnter((_params, info) => {
        if (info.fresh) {
          id = rig.spawn(1, 2);
          rig.follow("hero", id);
        } else {
          rig.move(id, 4, 2);
          kept = rig.spawn(6, 2);
          rig.follow("late", kept);
        }
      });
      onExit((info) => {
        if (kept !== undefined && rig.has(kept)) rig.despawn(kept);
        if (!info.kept) rig.despawn(id);
      });
    },
    { keepAlive: true },
  );
  const next = hero(rig, "Next", 9, "next");
  const pause = defineScene(
    "Pause",
    () => {
      let id: EntityId;
      onEnter(() => {
        id = rig.spawn(5, 5);
        rig.follow("over", id);
      });
      onExit(() => rig.despawn(id));
    },
    { overlay: "passthrough" },
  );
  const broken = defineScene("Broken", () => {
    onEnter(() => {
      throw new Error("broken");
    });
  });
  await runScenes(rig.engine, [level, next, pause, broken], "Level");
  const keeper = rig.spawn(0, 7, { speed: 60 });
  await rig.frames(3);
  rig.follow("keeper", keeper);
  const seen: Record<string, string[]> = {};
  const go = async (name: string, move: () => Promise<unknown>): Promise<void> => {
    await rig.frames(2);
    await afterStep(rig, 60);
    await move();
    const from = rig.pictures.length;
    await rig.frames(3);
    seen[name] = [`steps ${rig.clock[from]}`, ...rig.pictures.slice(from - 1)];
  };
  const nav = rig.navigator();
  await go("overlay", () => nav.push("Pause"));
  await go("close", () => nav.close("Pause"));
  await go("push", () => nav.push("Next"));
  await go("back to the kept", () => nav.back());
  await go("push rolled back", () => expect(nav.push("Broken")).rejects.toThrow("broken"));
  await go("replace", () => nav.replace("Next"));
  await go("replace rolled back", () => expect(nav.replace("Broken")).rejects.toThrow("broken"));
  return seen;
}

const Kinematic = defineActor("first-scene-kinematic", definePrefab([]), () => {
  useTransform();
  useKinematicBody({ initialPosition: { x: 3, y: 2 } });
  useBoxCollider({ w: 1, h: 1 });
  return { id: useEntityId() };
});

const Dynamic = defineActor("first-scene-dynamic", definePrefab([]), () => {
  useTransform3D();
  useDynamicBody({ initialPosition: { x: 3, y: 2, z: 1 } });
  useBoxCollider3D({ w: 1, h: 1, d: 1 });
  return { id: useEntityId() };
});

/** The pictures of a body actor a scene spawns, from the change on. */
async function bodyScene(dim: Dim): Promise<string[]> {
  const handle = await createRealEngine({
    variant: dim === "2d" ? "physics2d" : "physics3d",
    maxEntities: 32,
    physicsHz: 60,
    scenes: true,
  });
  const { engine } = handle;
  try {
    await engine.use(dim === "2d" ? Physics2DPlugin() : Physics3DPlugin());
    const Body = dim === "2d" ? Kinematic : Dynamic;
    await engine.use(Body._plugin);
    await engine.startExternal();
    const actors = engine.run(() => useActor(Body));
    let read: (() => string) | undefined;
    const pictures: string[] = [];
    engine.hooks.hook("engine:render", () => {
      if (read) pictures.push(read());
    });
    const level = defineScene("Level", () => {});
    const cave = defineScene("Cave", () => {
      onEnter(() => {
        const id = actors.spawn();
        if (dim === "2d") {
          const reader = engine.inject("transform:2d");
          const ref = reader.track(id);
          const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
          read = () => (reader.read(ref, out) ? `${out.x},${out.y}` : "none");
        } else {
          const reader = engine.inject("transform:3d");
          const ref = reader.track(id);
          const out = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
          const at = { ...out, scaleX: 1, scaleY: 1, scaleZ: 1 };
          read = () => (reader.read(ref, at) ? `${at.x},${at.y},${at.z}` : "none");
        }
      });
    });
    await runScenes(engine, [level, cave], "Level");
    await engine.advance(1 / 60);
    await engine.tryInject("scenes")?.replace("Cave");
    await engine.advance(1 / 144);
    return pictures;
  } finally {
    await handle.dispose();
  }
}

describe("the first picture of a scene", () => {
  it("replace at every rate", async () => {
    const seen: Record<string, string[]> = {};
    const wanted: Record<string, string[]> = {};
    for (const dim of DIMS) {
      for (const { hz, fps, rate } of RATES) {
        for (const ask of ["update", "between", "held before", "held after"] as const) {
          await withRig(dim, hz, fps, async (rig) => {
            seen[`${dim} ${rate} ${ask}`] = await replaced(rig, hz, ask);
          });
          const kind = ask === "update" || ask === "between" ? ask : "held";
          wanted[`${dim} ${rate} ${ask}`] = REPLACED[rate][kind];
        }
      }
    }
    expect(seen).toEqual(wanted);
  });

  it("overlay, wake, push, back, rollback", async () => {
    const seen: Record<string, unknown> = {};
    for (const dim of DIMS) {
      await withRig(dim, 60, 144, async (rig) => {
        seen[dim] = await moves(rig);
      });
    }
    const wanted = Object.fromEntries(
      Object.entries(MOVES).map(([name, pictures]) => [name, ["steps 0", ...pictures]]),
    );
    expect(seen).toEqual({ "2d": wanted, "3d": wanted });
  });

  it("first scene when running", async () => {
    const seen: Record<string, string[]> = {};
    const wanted: Record<string, string[]> = {};
    for (const dim of DIMS) {
      for (const { hz, fps, rate } of RATES) {
        await withRig(dim, hz, fps, async (rig) => {
          await afterStep(rig, hz);
          await runScenes(rig.engine, [hero(rig, "Meadow", 1)], "Meadow");
          await rig.frames(3);
          seen[`${dim} ${rate}`] = [`steps ${hz > 0 ? rig.clock[0] : "-"}`, ...rig.pictures];
        });
        wanted[`${dim} ${rate}`] = [
          `steps ${hz === 0 ? "-" : fps === 60 ? 1 : 0}`,
          ...runs([3, "1,2"]),
        ];
      }
    }
    expect(seen).toEqual(wanted);
  });

  it("own place for each", async () => {
    const seen: Record<string, unknown> = {};
    for (const dim of DIMS) {
      await withRig(dim, 60, 144, async (rig) => {
        const Pooled = defineActor(
          `first-scene-pooled-${dim}`,
          definePrefab([{ def: Marker, defaults: { v: 0 } }]),
          (props: { x: number }) => {
            const flat = dim === "2d" ? useTransform() : undefined;
            const solid = dim === "3d" ? useTransform3D() : undefined;
            const place = ({ x }: { x: number }): void => {
              flat?.setPosition(x, 6);
              solid?.setPosition(x, 6, 1);
            };
            place(props);
            onReset(place);
            return { id: useEntityId() };
          },
        );
        const Pool = defineActorPool(Pooled, { size: 1 });
        await rig.engine.use(Pooled._plugin);
        await rig.engine.use(Pool.plugin);
        const pool = rig.engine.run(() => useActorPool(Pool));
        const slots: number[] = [];
        const pooled: EntityId[] = [];
        const meadow = defineScene("Meadow", () => {
          let dead: EntityId;
          let id: EntityId;
          onEnter(() => {
            dead = rig.spawn(9, 9);
            id = pool.acquire({ x: 1 });
            slots.push(entityIndex(dead));
            pooled.push(id);
          });
          onExit(() => rig.despawn(dead));
        });
        const cave = defineScene("Cave", () => {
          onEnter(() => {
            const parent = rig.spawn(3, 2);
            slots.push(entityIndex(parent));
            rig.follow("reused", parent);
            rig.follow("child", rig.spawn(1, 1, { parent }));
            const again = pool.acquire({ x: 5 });
            pooled.push(again);
            rig.follow("pooled", again);
          });
        });
        await runScenes(rig.engine, [meadow, cave], "Meadow");
        const [resting] = pooled;
        if (resting === undefined) throw new Error("the first scene acquired nothing");
        rig.follow("pooled", resting);
        await rig.frames(2);
        // A release takes effect at the end of a frame: the actor is free before the change.
        await rig.inUpdate(() => pool.release(resting));
        await afterStep(rig, 60);
        const from = rig.pictures.length;
        await rig.navigator().replace("Cave");
        await rig.frames(1);
        seen[dim] = {
          sameSlot: slots[0] === slots[1],
          samePooled: pooled[0] === pooled[1],
          steps: rig.clock[from],
          pictures: rig.pictures.slice(from),
          body: await bodyScene(dim),
        };
      });
    }
    // `pooled` was followed first, then the new parent in the dead slot and its child.
    const own = { sameSlot: true, samePooled: true, steps: 0, pictures: ["5,6 3,2 4,3"] };
    expect(seen).toEqual({
      "2d": { ...own, body: ["3,2"] },
      "3d": { ...own, body: ["3,2,1"] },
    });
  });

  it("one call per entry", async () => {
    const seen: Record<string, unknown> = {};
    await withRig("2d", 60, 60, async (rig) => {
      const level = hero(rig, "Meadow", 1);
      const pause = defineScene("Pause", () => {}, { overlay: "passthrough" });
      const next = defineScene("Next", () => {});
      await runScenes(rig.engine, [level, hero(rig, "Cave", 9), pause, next], "Meadow");
      await rig.frames(3);
      const probe = rig.probeExports();
      const counted = async (run: () => Promise<unknown>): Promise<Record<string, number>> => {
        probe.reset();
        await run();
        return { ...probe.counts };
      };
      try {
        const quiet = await counted(() => rig.frames(1));
        const nav = rig.navigator();
        const calls: Record<string, number> = {};
        for (const [name, move] of [
          ["replace", () => nav.replace("Cave")],
          ["open", () => nav.push("Pause")],
          ["close", () => nav.close("Pause")],
          ["push", () => nav.push("Next")],
          ["back", () => nav.back()],
        ] as const) {
          calls[name] = (await counted(move))["update_transforms"] ?? 0;
        }
        await rig.frames(1);
        seen["calls"] = calls;
        seen["frame"] = quiet["update_transforms"];
        expect(await counted(() => rig.frames(1)), "a quiet frame").toEqual(quiet);
      } finally {
        probe.restore();
      }
    });
    expect(seen).toEqual({
      calls: { replace: 1, open: 1, close: 0, push: 1, back: 1 },
      frame: 1,
    });
  });

  it("a failed call is reported", async () => {
    await withRig("2d", 60, 60, async (rig) => {
      await runScenes(rig.engine, [hero(rig, "Meadow", 1), hero(rig, "Cave", 9)], "Meadow");
      await rig.frames(3);
      const errors: string[] = [];
      rig.engine.errors.on((event) => errors.push(`${event.level}: ${event.message}`));
      const proto: unknown = Object.getPrototypeOf(rig.engine.inject("wasm:bridge").engine());
      if (typeof proto !== "object" || proto === null) throw new Error("no prototype");
      const real = Object.getOwnPropertyDescriptor(proto, "update_transforms");
      if (real === undefined) throw new Error("no update_transforms");
      const boom = (): never => {
        throw new Error("boom");
      };
      Object.defineProperty(proto, "update_transforms", { ...real, value: boom });
      let result: unknown;
      try {
        result = await rig.navigator().replace("Cave");
      } finally {
        Object.defineProperty(proto, "update_transforms", real);
      }
      expect({ result, errors }).toEqual({
        result: { ok: true, scene: "Cave", from: "Meadow" },
        errors: ["error: update_transforms failed: boom"],
      });
    });
  });

  it("a stop during a wake", async () => {
    // No `_bridge`: the engine owns it, so `stop()` disposes it, as in a game.
    const engine = await createEngine({ variant: "light", maxEntities: 32 });
    const errors: string[] = [];
    engine.errors.on((event) => errors.push(`${event.level}: ${event.message}`));
    const bridge = engine.inject("wasm:bridge");
    const proto: unknown = Object.getPrototypeOf(bridge.engine());
    if (typeof proto !== "object" || proto === null) throw new Error("no prototype");
    const real = Object.getOwnPropertyDescriptor(proto, "update_transforms");
    const original: unknown = real?.value;
    if (real === undefined || typeof original !== "function") {
      throw new Error("no update_transforms");
    }
    let calls = 0;
    Object.defineProperty(proto, "update_transforms", {
      ...real,
      value(this: object): void {
        calls += 1;
        original.apply(this);
      },
    });
    try {
      let holding = false;
      let release = (): void => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      let waking = (): void => {};
      const level = defineScene(
        "Level",
        () => {
          onEnter(async (_params, info) => {
            if (info.fresh || !holding) return;
            waking();
            await held;
          });
        },
        { keepAlive: true },
      );
      await engine.startExternal();
      await runScenes(engine, [level, defineScene("Pause", () => {})], "Level");
      const scenes = engine.inject("scenes");
      await scenes.push("Pause");
      const before = calls;
      await scenes.back();
      const woke = calls - before;

      await scenes.push("Pause");
      holding = true;
      const asleep = new Promise<void>((resolve) => (waking = resolve));
      const back = scenes.back();
      await asleep;
      await engine.stop();
      release();
      await back;
      expect({ woke, disposed: !bridge.isActive(), errors }).toEqual({
        woke: 1,
        disposed: true,
        errors: [],
      });
    } finally {
      Object.defineProperty(proto, "update_transforms", real);
      await engine.stop();
    }
  });
});
