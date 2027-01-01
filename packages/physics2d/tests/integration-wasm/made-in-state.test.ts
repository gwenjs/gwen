/**
 * `useStates()` and physics2d: a body or a collider made in `enter` or `exit` is refused, a joint
 * is not. Real plugin, real `defineActor`, real pool, real WASM.
 */
import { afterEach, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";

import { useActor, useEntityId, useStates } from "#gwen/actor";
import * as physics2d from "@gwenjs/physics2d";
import { GwenError, type EntityId, type IGwenScope } from "@gwenjs/schema";
import type { UseJointHandle, UseJointOpts } from "../../src/types/joints";
import { disposeWorlds } from "../support/build-world";
import { codeOf, openJoints, useBall, WELD, type Joints } from "../support/joint";

afterEach(disposeWorlds);

const BODY = "use enable() and disable() of its handle in the state";
const CHARACTER = "call move() only in the states that need it";
const COLLIDER = "use enabled of its handle in the state";

const TRIANGLE = [
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: 0, y: 1 },
];

type Case = readonly [name: string, label: string, advice: string, make: () => unknown];

/** A collider composable, solid then sensor. */
const collider = (name: string, make: (sensor: boolean) => unknown): Case[] =>
  [false, true].map((sensor) => [
    name,
    `${name}${sensor ? " sensor" : ""}`,
    COLLIDER,
    () => make(sensor),
  ]);

const CASES: readonly Case[] = [
  ["useStaticBody", "useStaticBody", BODY, () => physics2d.useStaticBody()],
  ["useDynamicBody", "useDynamicBody", BODY, () => physics2d.useDynamicBody()],
  ["useKinematicBody", "useKinematicBody", BODY, () => physics2d.useKinematicBody()],
  [
    "useCharacterController",
    "useCharacterController",
    CHARACTER,
    () => physics2d.useCharacterController(),
  ],
  ...collider("useBoxCollider", (sensor) => physics2d.useBoxCollider({ w: 1, h: 1, sensor })),
  ...collider("useSphereCollider", (sensor) => physics2d.useSphereCollider({ radius: 1, sensor })),
  ...collider("useCapsuleCollider", (sensor) =>
    physics2d.useCapsuleCollider({ radius: 0.5, height: 2, sensor }),
  ),
  ...collider("usePolygonCollider", (sensor) =>
    physics2d.usePolygonCollider({ points: TRIANGLE, sensor }),
  ),
  ...collider("usePolylineCollider", (sensor) =>
    physics2d.usePolylineCollider({ points: TRIANGLE, sensor }),
  ),
];

const refusal = (name: string, advice: string) =>
  `${name}() in the enter or exit of a state. Call it in the factory of the actor, then ${advice}.`;

it("each composable refuses a state", async () => {
  const seen: unknown[] = [];
  const wanted: unknown[] = [];
  for (const factory of [false, true]) {
    const w = await openJoints();
    let builds = 0;
    const build = w.wasm.physics_build_bodies.bind(w.wasm);
    w.wasm.physics_build_bodies = (length) => {
      builds += 1;
      build(length);
    };
    for (const [name, label, advice, make] of CASES) {
      for (const where of ["enter", "exit"] as const) {
        let code: unknown = "not run";
        let message = "";
        let made = 0;
        const attempt = (): void => {
          const before = builds;
          code = "no error";
          try {
            make();
          } catch (error) {
            code = error instanceof GwenError ? error.code : String(error);
            message = error instanceof Error ? error.message : "";
          }
          made = builds - before;
        };
        let machine: { go(state: "b"): void } | undefined;
        const id = await w.spawn(() => {
          if (factory) useBall("still");
          machine = useStates("a", {
            a: where === "exit" ? { exit: attempt } : {},
            b: where === "enter" ? { enter: attempt } : {},
          });
        });
        w.engine.run(() => machine?.go("b"));
        await w.advance(1);
        // A record left behind would build at this call, which names the actor.
        const called = codeOf(() => w.physics.getPosition(id));
        const at = `${label} ${where} ${factory ? "with" : "without"} a factory body`;
        const said = message.includes(refusal(name, advice)) ? "said" : message;
        seen.push([at, code, said, made, called, w.physics.hasBody(id)]);
        wanted.push([at, "PHYSICS:MADE_IN_STATE", "said", 0, "no error", factory]);
      }
    }
  }
  expect(seen).toEqual(wanted);
});

const weld = (a: EntityId, b: EntityId): UseJointOpts => ({ ...WELD, bodyA: a, bodyB: b });

const solid = () => physics2d.useBoxCollider({ w: 1, h: 1 });

it("a joint ended at exit counts one", async () => {
  const w = await openJoints();
  const holder = await w.ball("still");
  let refused: unknown;
  let machine: { go(state: "a" | "b"): void } | undefined;
  const pool = await w.pooled(
    w.define(() => {
      const self = useEntityId();
      useBall("dynamic");
      let joint: UseJointHandle | undefined;
      machine = useStates("a", {
        a: {
          enter: () => {
            joint = w.useJoint(weld(holder, self));
            refused ??= codeOf(solid);
          },
          exit: () => joint?.dispose(),
        },
        b: {},
      });
    }),
  );
  const counts: number[] = [];
  const count = async (): Promise<void> => {
    await w.advance(1);
    counts.push(w.alive().length);
  };
  const go = async (state: "a" | "b"): Promise<void> => {
    w.engine.run(() => machine?.go(state));
    await count();
  };
  const life = async (): Promise<EntityId> => {
    const id = pool.acquire({ at: [2, 0] });
    await count();
    return id;
  };
  const first = await life();
  expect(refused).toBe("PHYSICS:MADE_IN_STATE");
  await go("b");
  await go("a");
  pool.release(first);
  await count();
  const second = await life();
  pool.release(second);
  await count();
  await life();
  expect(counts).toEqual([1, 0, 1, 0, 1, 0, 1]);
});

it("a refused sensor leaves no loop", async () => {
  const seen: unknown[] = [];
  const wanted: unknown[] = [];
  for (const when of ["first enter", "enter after go", "exit"] as const) {
    for (const factory of [false, true]) {
      const w = await openJoints();
      let code: unknown = "not run";
      const sensor = (): void => {
        code = codeOf(() => physics2d.useSphereCollider({ radius: 1, sensor: true }));
      };
      let machine: { go(state: "b"): void } | undefined;
      const pool = await w.pooled(
        w.define(() => {
          if (factory) useBall("dynamic");
          machine = useStates("a", {
            a: {
              ...(when === "first enter" && { enter: sensor }),
              ...(when === "exit" && { exit: sensor }),
            },
            b: when === "enter after go" ? { enter: sensor } : {},
          });
        }),
      );
      const first = pool.acquire({ at: [0, 0] });
      w.engine.run(() => machine?.go("b"));
      await w.advance(1);
      let next = first;
      const after = [codeOf(() => pool.release(first))];
      await w.advance(1);
      after.push(codeOf(() => void (next = pool.acquire({ at: [0, 0] }))));
      after.push(codeOf(() => w.physics.getPosition(next)));
      const at = `${when} ${factory ? "with" : "without"} a factory body`;
      seen.push([at, code, after]);
      wanted.push([at, "PHYSICS:MADE_IN_STATE", ["no error", "no error", "no error"]]);
    }
  }
  expect(seen).toEqual(wanted);
});

/** A fixed sensor ball at `(x, 0)`. */
function zoneAt(w: Joints, x: number): Promise<EntityId> {
  return w.ball("still", [x, 0]);
}

it("a state drives factory handles", async () => {
  const w = await openJoints();
  await zoneAt(w, -3);
  await zoneAt(w, 3);
  const child = w.define(() => void useBall("still"));
  await w.engine.use(child._plugin);

  let refused: unknown;
  let born: EntityId | undefined;
  let touches = (): number[] => [];
  let shapes: { go(state: "on" | "dim" | "off"): void } | undefined;
  const shaped = await w.pooled(
    w.define(() => {
      const body = physics2d.useDynamicBody({ gravityScale: 0 });
      const box = physics2d.useBoxCollider({ w: 1, h: 1, offsetX: -3 });
      const zone = physics2d.useSphereCollider({ radius: 0.5, offsetX: 3, sensor: true });
      touches = () => [box.touching, zone.touching];
      const set = (enabled: boolean): void => {
        box.enabled = enabled;
        zone.enabled = enabled;
      };
      shapes = useStates("on", {
        on: {},
        dim: {
          enter: () => {
            refused ??= codeOf(solid);
            born = useActor(child).spawn({ at: [10, 0] });
            set(false);
          },
          exit: () => set(true),
        },
        off: { enter: () => body.disable(), exit: () => body.enable() },
      });
    }),
  );

  const holder = await w.ball("still", [0, 20]);
  let held: { go(state: "on" | "loose"): void } | undefined;
  const hung = await w.pooled(
    w.define(() => {
      const self = useEntityId();
      useBall("dynamic");
      const joint = w.useJoint(weld(holder, self));
      held = useStates("on", {
        on: {},
        loose: { enter: () => joint.setEnabled(false), exit: () => joint.setEnabled(true) },
      });
    }),
  );

  for (const life of [1, 2]) {
    const actor = shaped.acquire({ at: [0, 0] });
    const weight = hung.acquire({ at: [2, 20] });
    const look = async (): Promise<unknown[]> => {
      await w.advance(3);
      return [w.physics.hasBody(actor), ...touches()];
    };
    const to = async (state: "on" | "dim" | "off"): Promise<unknown[]> => {
      w.engine.run(() => shapes?.go(state));
      return look();
    };
    const hang = async (state: "on" | "loose"): Promise<string> => {
      w.engine.run(() => held?.go(state));
      await w.advance(60);
      return Math.abs(w.y(weight) - 20) < 0.2 ? "held" : "fell";
    };
    born = undefined;
    const start = await look();
    const dim = await to("dim");
    expect(refused, `life ${life}`).toBe("PHYSICS:MADE_IN_STATE");
    const child1 = born === undefined ? false : w.physics.hasBody(born);
    const seen = [start, dim, await to("on"), await to("off"), await to("on")];
    expect(seen, `life ${life}`).toEqual([
      [true, 1, 1],
      [true, 0, 0],
      [true, 1, 1],
      [false, 0, 0],
      [true, 1, 1],
    ]);
    expect(child1, `life ${life}`).toBe(true);
    const joint = [await hang("on"), await hang("loose"), await hang("on")];
    expect(joint, `life ${life}`).toEqual(["held", "fell", "held"]);
    shaped.release(actor);
    hung.release(weight);
    await w.advance(1);
  }
  expect(w.logged).toEqual([]);
});

it("state queries stop in a pause", async () => {
  const w = await openJoints();
  const calls = { ray: 0, sweep: 0, overlap: 0 };
  const at = (query: keyof typeof calls) => () => {
    calls[query] += 1;
    return { x: 0, y: 0 };
  };
  const take = () => {
    const taken = { ...calls };
    calls.ray = calls.sweep = calls.overlap = 0;
    return taken;
  };
  const shape: physics2d.QueryShape = { type: "sphere", radius: 1 };
  const direction = { x: 1, y: 0 };
  const actors: IGwenScope[] = [];
  await w.spawn(() => {
    const scope = getCurrentScope();
    if (scope !== null) actors.push(scope);
    useStates("a", {
      a: {
        enter: () => {
          physics2d.useRaycast({ direction, origin: at("ray") });
          physics2d.useShapeCast({ shape, direction, origin: at("sweep") });
          physics2d.useOverlap({ shape, origin: at("overlap") });
        },
      },
    });
  });
  await w.advance(2);
  take();
  actors[0]?.pause();
  await w.advance(6);
  const paused = take();
  actors[0]?.resume();
  await w.advance(3);
  expect([paused, take()]).toEqual([
    { ray: 0, sweep: 0, overlap: 0 },
    { ray: 3, sweep: 3, overlap: 3 },
  ]);
});
