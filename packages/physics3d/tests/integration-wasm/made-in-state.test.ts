/**
 * `useStates()` and physics3d: a body or a collider made in `enter` or `exit` is refused, a joint
 * is not. Real plugin, real `defineActor`, real pool, real WASM.
 */
import { afterEach, expect, it, vi } from "vitest";

import { useActor, useEntityId, useStates } from "#gwen/actor";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCharacterController } from "../../src/composables/use-character-controller";
import { useCompoundCollider } from "../../src/composables/use-compound-collider";
import { useConvexCollider } from "../../src/composables/use-convex-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useHeightfieldCollider } from "../../src/composables/use-heightfield-collider";
import { useJoint, type UseJointHandle, type UseJointOpts } from "../../src/composables/use-joint";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useMeshCollider } from "../../src/composables/use-mesh-collider";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import { codeOf, disposeActorWorlds, openActorWorld, square, thrown } from "../support/actor-world";

afterEach(async () => {
  await disposeActorWorlds();
  vi.unstubAllGlobals();
});

type World = Awaited<ReturnType<typeof openActorWorld>>;

/** The code `run` throws, else "no error". */
function thrownCode(run: () => unknown): string {
  const error = thrown(() => void run());
  return error === undefined ? "no error" : codeOf(error);
}

const BODY = "use enable() and disable() of its handle in the state";
const CHARACTER = "call move() only in the states that need it";
const COLLIDER = "use enabled of its handle in the state";
const COMPOUND = "use enabled of each of its colliders in the state";

/** Where each refused collider would be: an actor of the factory body is at the origin. */
const AWAY = 5;

const corners = [-0.5, 0.5].flatMap((x) =>
  [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].flatMap((z) => [x, y, z])),
);

/** A cube 1 m wide at `AWAY`: a convex takes no offset. */
const hull = () =>
  new Float32Array(corners.map((value, i) => (i % 3 === 0 ? value + AWAY : value)));

const FLOOR = { heights: new Float32Array(4), rows: 2, cols: 2, scaleX: 20, scaleZ: 20 };

/** A new url at each call: a second load of one url would not fetch again. */
let baked = 0;

type Case = readonly [name: string, label: string, advice: string, make: () => unknown];

/** A collider composable, solid then sensor. */
const collider = (name: string, advice: string, make: (sensor: boolean) => unknown): Case[] =>
  [false, true].map((sensor) => [
    name,
    `${name}${sensor ? " sensor" : ""}`,
    advice,
    () => make(sensor),
  ]);

const CASES: readonly Case[] = [
  ["useStaticBody", "useStaticBody", BODY, () => useStaticBody()],
  ["useDynamicBody", "useDynamicBody", BODY, () => useDynamicBody()],
  ["useKinematicBody", "useKinematicBody", BODY, () => useKinematicBody()],
  ["useCharacterController", "useCharacterController", CHARACTER, () => useCharacterController()],
  ...collider("useBoxCollider", COLLIDER, (sensor) =>
    useBoxCollider({ w: 1, h: 1, offsetX: AWAY, sensor }),
  ),
  ...collider("useSphereCollider", COLLIDER, (sensor) =>
    useSphereCollider({ radius: 0.5, offsetX: AWAY, sensor }),
  ),
  ...collider("useCapsuleCollider", COLLIDER, (sensor) =>
    useCapsuleCollider({ radius: 0.5, height: 2, offsetX: AWAY, sensor }),
  ),
  ...collider("useCompoundCollider", COMPOUND, (sensor) =>
    useCompoundCollider({ shapes: [{ type: "sphere", radius: 0.5, offsetX: AWAY, sensor }] }),
  ),
  ...collider("useConvexCollider", COLLIDER, (sensor) =>
    useConvexCollider({ vertices: hull(), sensor }),
  ),
  [
    "useHeightfieldCollider",
    "useHeightfieldCollider",
    COLLIDER,
    () => useHeightfieldCollider(FLOOR),
  ],
  ...collider("useMeshCollider", COLLIDER, (sensor) =>
    useMeshCollider({ ...square(), offsetX: AWAY, sensor }),
  ),
  [
    "useMeshCollider",
    "useMeshCollider baked",
    COLLIDER,
    () => useMeshCollider({ __bvhUrl: `/bvh/state-${(baked += 1)}.bin` }),
  ],
];

const refusal = (name: string, advice: string) =>
  `${name}() in the enter or exit of a state. Call it in the factory of the actor, then ${advice}.`;

/** Whether a collider of `id` is away from its body, where the refused ones would be. */
function isAway(world: World, id: EntityId): boolean {
  const found = world.physics.overlapShape(
    { x: AWAY, y: 0, z: 0 },
    { x: 0, y: 0, z: 0, w: 1 },
    { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
    { maxResults: 128 },
  );
  return found.includes(id);
}

it("each composable refuses a state", async () => {
  let loads = 0;
  // A load that never answers: only its start counts.
  vi.stubGlobal("fetch", () => {
    loads += 1;
    return new Promise(() => undefined);
  });
  const seen: unknown[] = [];
  const wanted: unknown[] = [];
  for (const factory of [false, true]) {
    const world = await openActorWorld(0);
    // Every listener a composable adds to the engine goes through this call.
    let hooked = 0;
    const hooks = world.engine.hooks;
    const hook = hooks.hook.bind(hooks);
    const counted: typeof hook = (name, listener, options) => {
      hooked += 1;
      return hook(name, listener, options);
    };
    hooks.hook = counted;
    // The overlap query does not see a heightfield: its adds are counted.
    let floors = 0;
    const addFloor = world.wasm.physics3d_add_heightfield_collider.bind(world.wasm);
    world.wasm.physics3d_add_heightfield_collider = (...args: Parameters<typeof addFloor>) => {
      floors += 1;
      return addFloor(...args);
    };
    // The probe of the refused colliders finds a sensor of a factory.
    const probe = await world.spawn(() => {
      useStaticBody();
      useSphereCollider({ radius: 0.5, offsetX: AWAY, sensor: true });
    });
    await world.advance(1);
    expect(isAway(world, probe)).toBe(true);
    for (const [name, label, advice, make] of CASES) {
      for (const where of ["enter", "exit"] as const) {
        let code: unknown = "not run";
        let message = "";
        let listened = 0;
        const attempt = (): void => {
          const before = hooked;
          code = "no error";
          try {
            make();
          } catch (error) {
            code = error instanceof GwenError ? error.code : String(error);
            message = error instanceof Error ? error.message : "";
          }
          listened = hooked - before;
        };
        let machine: { go(state: "b"): void } | undefined;
        const id = await world.spawn(() => {
          if (factory) {
            useStaticBody();
            useBoxCollider({ w: 1, h: 1 });
          }
          machine = useStates("a", {
            a: where === "exit" ? { exit: attempt } : {},
            b: where === "enter" ? { enter: attempt } : {},
          });
        });
        loads = 0;
        floors = 0;
        world.engine.run(() => machine?.go("b"));
        await world.advance(1);
        // A record left behind would build at this call, which names the actor.
        const called = thrownCode(() => world.physics.getLinearVelocity(id));
        const at = `${label} ${where} ${factory ? "with" : "without"} a factory body`;
        const said = message.includes(refusal(name, advice)) ? "said" : message;
        const body = world.physics.hasBody(id);
        const added = floors > 0 || (factory && isAway(world, id));
        seen.push([at, code, said, listened, loads, called, body, added]);
        wanted.push([at, "PHYSICS:MADE_IN_STATE", "said", 0, 0, "no error", factory, false]);
        // Only this actor and the probe are ever at the query.
        world.engine.destroyEntity(id);
      }
    }
    // A compound with no shape makes nothing, so it is not refused.
    let empty: unknown = "not run";
    const lone = await world.spawn(() => {
      useStates("a", {
        a: { enter: () => void (empty = thrownCode(() => useCompoundCollider({ shapes: [] }))) },
      });
    });
    seen.push(["an empty compound", empty, world.physics.hasBody(lone)]);
    wanted.push(["an empty compound", "no error", false]);
  }
  expect(seen).toEqual(wanted);
});

/** Welds the current actor 2 m right of `anchor`: held, it rests at (2, 20). */
const weld = (anchor: EntityId): UseJointOpts => ({
  type: "fixed",
  bodyA: anchor,
  bodyB: useEntityId(),
  anchorA: { x: 2 },
});

/** A fixed body at `(x, y)`, made by the service, with a sensor ball when `zone`. */
function fixedAt(world: World, x: number, y: number, zone = false): EntityId {
  const id = world.engine.createEntity();
  world.physics.createBody(id, { kind: "fixed", initialPosition: { x, y, z: 0 } });
  if (zone)
    world.physics.addCollider(id, { shape: { type: "sphere", radius: 0.5 }, isSensor: true });
  return id;
}

const hung = () => {
  useDynamicBody({ initialPosition: { x: 2, y: 20, z: 0 } });
  useBoxCollider({ w: 1, h: 1 });
};

const solid = () => useBoxCollider({ w: 1, h: 1 });

it("a joint ended at exit counts one", async () => {
  const world = await openActorWorld();
  const made: number[] = [];
  const add = world.wasm.physics3d_add_fixed_joint.bind(world.wasm);
  world.wasm.physics3d_add_fixed_joint = (...args: Parameters<typeof add>) => {
    const id = add(...args);
    made.push(id);
    return id;
  };
  /** The joints still in the world. */
  const alive = (): number =>
    made.filter((id) => {
      try {
        world.wasm.physics3d_set_joint_enabled(id, true);
        return true;
      } catch {
        return false;
      }
    }).length;
  const anchor = fixedAt(world, 0, 20);
  let refused: unknown;
  let machine: { go(state: "a" | "b"): void } | undefined;
  const pool = await world.pooled(() => {
    hung();
    let joint: UseJointHandle | undefined;
    machine = useStates("a", {
      a: {
        enter: () => {
          joint = useJoint(weld(anchor));
          refused ??= thrownCode(solid);
        },
        exit: () => joint?.dispose(),
      },
      b: {},
    });
  });
  const counts: number[] = [];
  const count = async (): Promise<void> => {
    await world.advance(1);
    counts.push(alive());
  };
  const go = async (state: "a" | "b"): Promise<void> => {
    world.engine.run(() => machine?.go(state));
    await count();
  };
  const life = async (): Promise<EntityId> => {
    const id = pool.acquire();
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

it("a state drives factory handles", async () => {
  const world = await openActorWorld();
  fixedAt(world, -3, 0, true);
  fixedAt(world, 3, 0, true);
  const child = world.define(() => void useStaticBody());
  await world.engine.use(child._plugin);

  let refused: unknown;
  let born: EntityId | undefined;
  let touches = (): number[] => [];
  let shapes: { go(state: "on" | "dim" | "off"): void } | undefined;
  const shaped = await world.pooled(() => {
    const body = useDynamicBody({ gravityScale: 0 });
    const box = useBoxCollider({ w: 1, h: 1, offsetX: -3 });
    const zone = useSphereCollider({ radius: 0.5, offsetX: 3, sensor: true });
    touches = () => [box.touching, zone.touching];
    const set = (enabled: boolean): void => {
      box.enabled = enabled;
      zone.enabled = enabled;
    };
    shapes = useStates("on", {
      on: {},
      dim: {
        enter: () => {
          refused ??= thrownCode(solid);
          born = useActor(child).spawn();
          set(false);
        },
        exit: () => set(true),
      },
      off: { enter: () => body.disable(), exit: () => body.enable() },
    });
  });

  const anchor = fixedAt(world, 0, 20);
  let held: { go(state: "on" | "loose"): void } | undefined;
  const weighted = await world.pooled(() => {
    hung();
    const joint = useJoint(weld(anchor));
    held = useStates("on", {
      on: {},
      loose: { enter: () => joint.setEnabled(false), exit: () => joint.setEnabled(true) },
    });
  });

  for (const life of [1, 2]) {
    const actor = shaped.acquire();
    const weight = weighted.acquire();
    const look = async (): Promise<unknown[]> => {
      await world.advance(3);
      return [world.physics.hasBody(actor), ...touches()];
    };
    const to = async (state: "on" | "dim" | "off"): Promise<unknown[]> => {
      world.engine.run(() => shapes?.go(state));
      return look();
    };
    const hang = async (state: "on" | "loose"): Promise<string> => {
      world.engine.run(() => held?.go(state));
      await world.advance(60);
      return Math.abs(world.y(weight) - 20) < 0.2 ? "held" : "fell";
    };
    born = undefined;
    const start = await look();
    const dim = await to("dim");
    expect(refused, `life ${life}`).toBe("PHYSICS:MADE_IN_STATE");
    const childBody = born === undefined ? false : world.physics.hasBody(born);
    const seen = [start, dim, await to("on"), await to("off"), await to("on")];
    expect(seen, `life ${life}`).toEqual([
      [true, 1, 1],
      [true, 0, 0],
      [true, 1, 1],
      [false, 0, 0],
      [true, 1, 1],
    ]);
    expect(childBody, `life ${life}`).toBe(true);
    const joint = [await hang("on"), await hang("loose"), await hang("on")];
    expect(joint, `life ${life}`).toEqual(["held", "fell", "held"]);
    shaped.release(actor);
    weighted.release(weight);
    await world.advance(1);
  }
});
