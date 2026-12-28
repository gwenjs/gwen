/**
 * What the 3D physics pages and the character page say, EN and FR, and what the real WASM does.
 * Each test reads its sentence first, then makes the fact. Real `defineActor`, dev and production.
 * +Y up. The hero is a capsule of radius 0.3 and height 1: its centre rests 0.82 over a floor.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor, useEntityId, useTransform3D } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import type { EntityId } from "@gwenjs/schema";
import {
  onContact,
  useBoxCollider,
  useCapsuleCollider,
  useCharacterController,
  useDynamicBody,
  useKinematicBody,
  useMeshCollider,
  useStaticBody,
  type BoxColliderHandle,
  type KinematicBodyHandle,
  type UseCharacterControllerHandle,
} from "../../src/index";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

afterEach(disposeActorWorlds);

const REST = 0.82;
const ZERO = { x: 0, y: 0, z: 0 };
const CAPSULE = { radius: 0.3, height: 1 };

const page = (path: string) =>
  readFileSync(new URL(`../../../../docs/${path}.md`, import.meta.url), "utf8");

/** Each page of `paths` holds the EN sentences, and its FR twin the FR ones. */
function says(paths: readonly string[], en: readonly string[], fr: readonly string[]): void {
  for (const path of paths) {
    for (const sentence of en) expect(page(path), path).toContain(sentence);
    for (const sentence of fr) expect(page(`fr/${path}`), `fr/${path}`).toContain(sentence);
  }
}

type Vec = [number, number, number];

interface Place {
  readonly at: Vec;
  readonly parent?: { readonly entityId: EntityId };
  readonly scale?: number;
}

const At = definePrefab([], { init: (_: void, set) => set.at3d(0, 0, 0) });

async function open(gravityY: number) {
  const world = await openActorWorld(gravityY);
  const { engine, physics } = world;
  const spawn = async (setup: () => void, { at, parent, scale }: Place) => {
    let own: EntityId | undefined;
    const def = defineActor(At, () => {
      own = useEntityId();
      if (scale !== undefined) useTransform3D().setScale(scale, scale, scale);
      setup();
      return {};
    });
    await engine.use(def._plugin);
    engine.run(() =>
      // The prefab has an `init`: a lone object would be read as its props.
      useActor(def).spawn(undefined, { at, ...(parent === undefined ? {} : { parent }) }),
    );
    if (own === undefined) throw new Error("no actor");
    return own;
  };
  /** A box, static unless a body composable is given. */
  const box = (at: Vec, size: { w: number; h: number; d: number }) =>
    spawn(
      () => {
        useStaticBody();
        useBoxCollider(size);
      },
      { at },
    );
  /** Its top is at y 0. */
  const floor = () => box([0, -0.5, 0], { w: 40, h: 1, d: 40 });
  const at = (id: EntityId) =>
    physics.getBodyState(id)?.position ?? { x: Number.NaN, y: Number.NaN, z: Number.NaN };
  return { ...world, spawn, floor, at };
}

/** A hero that calls `move()` each frame at velocity 0. */
function stillHero(): UseCharacterControllerHandle {
  const hero = useCharacterController();
  onUpdate((dt) => hero.move(ZERO, dt));
  return hero;
}

const QUIET = [
  "Solid colliders of a hero, of a kinematic body and of a static body say nothing to each other: not by `onContact`, not by `onEnter`, not in `touching`.",
  "The hero hears of the two others by `onMeet`. It is the same in 2D and 3D.",
];
const QUIET_FR = [
  "Les colliders solides d'un héros, d'un corps cinématique et d'un corps statique ne se disent rien : ni par `onContact`, ni par `onEnter`, ni dans `touching`.",
  "Le héros connaît les deux autres par `onMeet`. C'est pareil en 2D et en 3D.",
];
const THROUGH = [
  "A kinematic block that comes at a hero that stands still goes through it in 2D and pushes it in 3D, when the hero calls `move()` at velocity 0 each frame.",
  "With no `move()` call, a 3D hero is not pushed either.",
];
const THROUGH_FR = [
  "Un bloc cinématique qui arrive sur un héros immobile le traverse en 2D et le pousse en 3D, quand le héros appelle `move()` avec une vitesse nulle à chaque frame.",
  "Sans appel à `move()`, un héros 3D n'est pas poussé non plus.",
];
const PAGES = ["api/physics2d", "physics/character-controller"];
const GUIDE = ["physics/physics3d-composables"];

describe("the 3D pages", () => {
  it("3D solid bodies speak by onMeet alone", async () => {
    says(PAGES, QUIET, QUIET_FR);
    const world = await open(0);
    const heard: string[] = [];
    const shapes: { readonly touching: number }[] = [];
    const listen = (who: string, shape: BoxColliderHandle) => {
      onContact(() => heard.push(`${who} onContact`));
      shape.onEnter(() => heard.push(`${who} onEnter`));
      shapes.push(shape);
    };
    const size = { w: 1, h: 1, d: 1 };
    // The three are at the same place, one inside the others.
    const still: Place = { at: [0, 0, 0] };
    const fixed = await world.spawn(() => {
      useStaticBody();
      listen("static", useBoxCollider(size));
    }, still);
    const block = await world.spawn(() => {
      useKinematicBody();
      listen("kinematic", useBoxCollider(size));
    }, still);
    const met = new Set<EntityId | undefined>();
    await world.spawn(() => {
      stillHero().onMeet((other) => met.add(other));
      const shape = useCapsuleCollider(CAPSULE);
      onContact(() => heard.push("hero onContact"));
      shape.onEnter(() => heard.push("hero onEnter"));
      shapes.push(shape);
    }, still);
    await world.advance(10);
    expect(heard).toEqual([]);
    expect(shapes.map((shape) => shape.touching)).toEqual([0, 0, 0]);
    expect(met).toEqual(new Set([fixed, block]));
    // The same callbacks do speak of a dynamic body.
    await world.spawn(() => {
      useDynamicBody();
      useBoxCollider(size);
    }, still);
    await world.advance(2);
    expect(heard).toEqual(expect.arrayContaining(["static onContact", "static onEnter"]));
  });

  it("a kinematic block pushes a 3D hero", async () => {
    says(PAGES, THROUGH, THROUGH_FR);
    for (const moves of [true, false]) {
      const world = await open(-20);
      await world.floor();
      const hero = await world.spawn(
        () => {
          if (moves) stillHero();
          else useCharacterController();
          useCapsuleCollider(CAPSULE);
        },
        { at: [0, REST, 0] },
      );
      let drive: KinematicBodyHandle | undefined;
      const block = await world.spawn(
        () => {
          drive = useKinematicBody();
          useBoxCollider({ w: 0.6, h: 1.6, d: 0.6 });
        },
        { at: [1.5, 0.82, 0] },
      );
      await world.advance(10);
      drive?.setVelocity(-1, 0, 0);
      await world.advance(150);
      expect(world.at(block).x).toBeLessThan(-0.9);
      if (moves) expect(world.at(hero).x, "with move()").toBeLessThan(-1);
      else expect(world.at(hero).x, "with no move()").toBeCloseTo(0, 2);
    }
  });

  it("3D scale moves a body, not its size", async () => {
    says(
      GUIDE,
      [
        "No collider takes a scale, neither of the actor nor of its parent, not even a mesh collider. The drawn mesh (the picture) takes it. Multiply the sizes instead. The place does follow the parent.",
      ],
      [
        "Aucun collider ne prend d'échelle, ni celle de l'acteur, ni celle de son parent, même un collider de mesh. Le mesh dessiné (l'image) la prend. Multipliez les tailles. La place, elle, suit le parent.",
      ],
    );
    const world = await open(0);
    const holder = await world.spawn(() => {}, { at: [10, 0, 0], scale: 3 });
    const plane = {
      vertices: new Float32Array([-1, 0.5, -1, 1, 0.5, -1, 1, 0.5, 1, -1, 0.5, 1]),
      indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
    };
    const unit = { w: 1, h: 1, d: 1 };
    /** Each shape has its top 0.5 over its body and is 1 to 2 wide. */
    const shapes = [
      () => [useStaticBody(), useBoxCollider(unit)],
      () => [useKinematicBody(), useBoxCollider(unit)],
      () => [useDynamicBody({ gravityScale: 0 }), useBoxCollider(unit)],
      () => [useStaticBody(), useMeshCollider(plane)],
    ];
    const made = async (setup: () => unknown, place: Place) => {
      let node: ReturnType<typeof useTransform3D> | undefined;
      const id = await world.spawn(() => {
        node = useTransform3D();
        setup();
      }, place);
      await world.advance(3);
      const { x, y, z } = world.at(id);
      /** How far under a point 10 over the body a ray at `dx` from it hits. */
      const under = (dx: number) =>
        world.physics.castRay({ x: x + dx, y: y + 10, z }, { x: 0, y: -1, z: 0 }, 20, {});
      // 1.2 m aside, a shape three times as large would still be hit.
      return [x, y, 10 - (under(0)?.distance ?? Number.NaN), under(1.2), node?.world.scaleX];
    };
    const near = (value: number) => expect.closeTo(value, 3);
    for (const [index, setup] of shapes.entries()) {
      const own = -10 * (index + 1);
      expect(await made(setup, { at: [own, 0, 0], scale: 3 })).toEqual([
        near(own),
        near(0),
        near(0.5),
        null,
        3,
      ]);
      const local = 3 * index + 1;
      expect(await made(setup, { at: [local, 0, 0], parent: { entityId: holder } })).toEqual([
        near(10 + 3 * local),
        near(0),
        near(0.5),
        null,
        3,
      ]);
    }
  });

  it("3D moveTo is in world numbers", async () => {
    says(
      GUIDE,
      ["`moveTo` of a kinematic body takes world numbers, under a parent too."],
      ["`moveTo` d'un corps cinématique prend des unités monde, sous un parent aussi."],
    );
    const world = await open(0);
    const holder = await world.spawn(() => {}, { at: [10, 0, 0], scale: 3 });
    let drive: KinematicBodyHandle | undefined;
    let node: ReturnType<typeof useTransform3D> | undefined;
    const id = await world.spawn(
      () => {
        node = useTransform3D();
        drive = useKinematicBody();
        useBoxCollider({ w: 1, h: 1, d: 1 });
      },
      { at: [1, 0, 0], parent: { entityId: holder } },
    );
    await world.advance(2);
    drive?.moveTo(20, 1, 0);
    await world.advance(2);
    const near = (value: number) => expect.closeTo(value, 3);
    expect(world.at(id)).toEqual({ x: near(20), y: near(1), z: near(0) });
    expect([node?.world.x, node?.world.y]).toEqual([near(20), near(1)]);
  });

  it("only a sensor stops a lift on a hero", async () => {
    says(
      ["physics/character-controller"],
      [
        "A 3D lift that comes down on a hero goes through it: the hero sinks into the floor, then ends on top of the lift.",
        "To stop the lift, put a sensor under it and stop it when the sensor tells of the hero. The sensor tells of the floor too: sort by entity, or use a group.",
      ],
      [
        "Un ascenseur 3D qui descend sur un héros le traverse : le héros s'enfonce dans le sol, puis finit sur l'ascenseur.",
        "Pour arrêter l'ascenseur, mettez un capteur dessous et arrêtez-le quand le capteur signale le héros. Le capteur signale aussi le sol : triez par entité ou utilisez un groupe.",
      ],
    );
    for (const sensor of [false, true]) {
      const world = await open(-20);
      const floor = await world.floor();
      const heroes = new Set<EntityId>();
      const solid: EntityId[] = [];
      const under: EntityId[] = [];
      /** A lift at `x` that goes down at 1 m/s to the floor, unless its sensor finds the hero. */
      const lift = (x: number) => {
        let stopped = false;
        let own: EntityId | undefined;
        return world.spawn(
          () => {
            own = useEntityId();
            const body = useKinematicBody();
            useBoxCollider({ w: 2, h: 0.5, d: 2 }).onEnter((other) => solid.push(other));
            if (sensor) {
              useBoxCollider({ w: 2, h: 0.5, d: 2, offsetY: -0.5, sensor: true }).onEnter(
                (other) => {
                  under.push(other);
                  if (heroes.has(other)) stopped = true;
                },
              );
            }
            onUpdate(() => {
              const low = own !== undefined && world.at(own).y <= 0.25;
              body.setVelocity(0, stopped || low ? 0 : -1, 0);
            });
          },
          { at: [x, 3, 0] },
        );
      };
      const above = await lift(0);
      // The same lift with nobody under it.
      await lift(10);
      await world.advance(1);
      const hero = await world.spawn(
        () => {
          const character = useCharacterController();
          useCapsuleCollider(CAPSULE);
          const velocity = { x: 0, y: 0, z: 0 };
          onUpdate((dt) => {
            velocity.y = character.grounded ? 0 : velocity.y - 20 * dt;
            character.move(velocity, dt);
          });
        },
        { at: [0, REST, 0] },
      );
      heroes.add(hero);
      let lowest = REST;
      for (let frame = 0; frame < 260; frame += 1) {
        await world.advance(1);
        lowest = Math.min(lowest, world.at(hero).y);
      }
      const feet = world.at(hero).y - REST;
      const top = world.at(above).y + 0.25;
      // The solid collider of the lift never speaks, of the hero or of the floor.
      expect(solid).toEqual([]);
      if (sensor) {
        expect(under).toEqual(expect.arrayContaining([hero, floor]));
        expect(lowest, "the hero does not sink").toBeCloseTo(REST, 2);
        expect(top, "the lift stops over the head").toBeGreaterThan(1.6);
        expect(feet, "the hero stays on the floor").toBeCloseTo(0, 2);
      } else {
        expect(lowest, "into the floor").toBeLessThan(REST - 0.05);
        expect(feet, "on top of the lift").toBeGreaterThan(top - 0.05);
      }
    }
  });
});
