/**
 * What the 2D physics pages say, EN and FR, and what the real WASM does. A test of a sentence
 * reads it first, then makes the fact. A test of an example runs the code of the page.
 * Real `defineActor`, public entry, dev and production. The default world: +Y down.
 */
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";

import * as actor from "#gwen/actor";
import { defineActor, definePrefab, useActor, useEntityId, useTransform } from "#gwen/actor";
import * as system from "#gwen/system";
import { onUpdate } from "#gwen/system";
import * as physics2d from "@gwenjs/physics2d";
import type { EntityId } from "@gwenjs/schema";
import { disposeWorlds, openEngine } from "../support/build-world";

afterEach(disposeWorlds);

const DT = 1 / 60;
/** A 16 by 32 hero at y 0 rests on a floor whose top is here. */
const TOP = 16.3;

const page = (path: string) =>
  readFileSync(new URL(`../../../../docs/${path}.md`, import.meta.url), "utf8");

/** Each page of `paths` holds the EN sentences, and its FR twin the FR ones. */
function says(paths: readonly string[], en: readonly string[], fr: readonly string[]): void {
  for (const path of paths) {
    for (const sentence of en) expect(page(path), path).toContain(sentence);
    for (const sentence of fr) expect(page(`fr/${path}`), `fr/${path}`).toContain(sentence);
  }
}

/** The `ts check` fence that follows `marker`, as the page writes it. */
function fence(file: string, marker: string): string {
  const [, rest = ""] = page(file).split(marker);
  const [section = ""] = rest.split(/\n##+ /);
  const [, code] = /```ts check\n([\s\S]*?)```/.exec(section) ?? [];
  expect(code, `${file}: a ts check fence after "${marker}"`).toBeDefined();
  return code ?? "";
}

/** The exports of the code of a page. `inputs` stand for what the page only declares. */
function load(code: string, inputs: Record<string, object> = {}) {
  const modules = new Map<string, object>([
    ["@gwenjs/physics2d", physics2d],
    ["@gwenjs/core/actor", actor],
    ["@gwenjs/core/system", system],
  ]);
  const options = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 };
  const { outputText } = ts.transpileModule(code, { compilerOptions: options });
  const exported: Record<string, ReturnType<typeof defineActor> | undefined> = {};
  compileFunction(outputText, ["require", "exports", ...Object.keys(inputs)])(
    (name: string) => modules.get(name),
    exported,
    ...Object.values(inputs),
  );
  return (name: string) => {
    const def = exported[name];
    if (def === undefined) throw new Error(`the page exports no ${name}`);
    return def;
  };
}

interface Place {
  readonly at: [number, number];
  readonly scale?: [number, number];
  readonly parent?: { readonly entityId: EntityId };
}

async function open() {
  const { handle } = await openEngine(64);
  const { engine } = handle;
  await engine.use(physics2d.Physics2DPlugin({ maxEntities: 64 }));
  const physics = engine.inject("physics2d");
  const advance = (frames: number) => handle.advance(frames, DT);
  const put = async (def: ReturnType<typeof defineActor>, place: Place) => {
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn(place));
  };
  const spawn = (setup: () => void, place: Place) =>
    put(
      defineActor(definePrefab([]), () => {
        setup();
        return {};
      }),
      place,
    );
  const floor = () =>
    spawn(
      () => {
        physics2d.useStaticBody();
        physics2d.useBoxCollider({ w: 2000, h: 40 });
      },
      { at: [0, TOP + 20] },
    );
  const at = (id: EntityId) => physics.getPosition(id) ?? { x: Number.NaN, y: Number.NaN };
  return { engine, physics, advance, put, spawn, floor, at };
}

/** A hero that calls `move()` each frame at velocity 0. */
function stillHero(): physics2d.UseCharacterControllerHandle {
  const hero = physics2d.useCharacterController();
  onUpdate((dt) => hero.move({ x: 0, y: 0 }, dt));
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
const GUIDE = ["physics/physics2d-composables"];

describe("the 2D pages", () => {
  it("the guide hero walks and jumps", async () => {
    for (const [file, title] of [
      ["physics/physics2d-composables", "### Platformer Character"],
      ["fr/physics/physics2d-composables", "### Personnage de plateforme"],
    ] as const) {
      const code = fence(file, title);
      expect(code, file).toContain("useCharacterController(");
      const walk = { value: 0 };
      const jump = { isJustTriggered: false };
      const player = load(code, { walk, jump })("PlayerActor");
      const world = await open();
      await world.floor();
      const id = await world.put(player, { at: [0, -40] });
      await world.advance(60);
      const rest = { ...world.at(id) };
      walk.value = 1;
      await world.advance(30);
      const walked = world.at(id).x - rest.x;
      walk.value = 0;
      jump.isJustTriggered = true;
      await world.advance(1);
      jump.isJustTriggered = false;
      let top = world.at(id).y;
      for (let frame = 0; frame < 40; frame += 1) {
        await world.advance(1);
        top = Math.min(top, world.at(id).y);
      }
      // Half a second of walk, and a jump of more than its own height: +Y is down.
      expect(walked, file).toBeGreaterThan(180);
      expect(rest.y - top, file).toBeGreaterThan(80);
    }
  });

  it("the hill of the docs is higher in its middle", async () => {
    for (const [file, marker] of [
      ["api/physics2d", "**Example:** a hill."],
      ["fr/api/physics2d", "**Exemple :** une colline."],
    ] as const) {
      const hill = load(fence(file, marker))("HillActor");
      const world = await open();
      await world.put(hill, { at: [0, 0] });
      await world.advance(2);
      /** How high the ground is at `x`: up is -Y. */
      const height = (x: number) => {
        const hit = physics2d.castRay(world.physics, {
          origin: { x, y: -500 },
          direction: { x: 0, y: 1 },
          maxDist: 1000,
        });
        return 500 - (hit?.distance ?? Number.NaN);
      };
      expect(height(0), file).toBeGreaterThan(height(-150) + 20);
      expect(height(0), file).toBeGreaterThan(height(150) + 20);
    }
  });

  it("2D solid bodies speak by onMeet alone", async () => {
    says(PAGES, QUIET, QUIET_FR);
    const world = await open();
    const heard: string[] = [];
    const shapes: physics2d.BoxColliderHandle[] = [];
    const listen = (who: string) => {
      physics2d.onContact(() => heard.push(`${who} onContact`));
      const shape = physics2d.useBoxCollider({ w: 16, h: 32 });
      shape.onEnter(() => heard.push(`${who} onEnter`));
      shapes.push(shape);
    };
    // The three are at the same place, one inside the others.
    const still = { at: [0, 0] as [number, number] };
    const fixed = await world.spawn(() => {
      physics2d.useStaticBody();
      listen("static");
    }, still);
    const block = await world.spawn(() => {
      physics2d.useKinematicBody();
      listen("kinematic");
    }, still);
    const met = new Set<EntityId | undefined>();
    await world.spawn(() => {
      stillHero().onMeet((other) => met.add(other));
      listen("hero");
    }, still);
    await world.advance(10);
    expect(heard).toEqual([]);
    expect(shapes.map((shape) => shape.touching)).toEqual([0, 0, 0]);
    expect(met).toEqual(new Set([fixed, block]));
    // The same callbacks do speak of a dynamic body.
    await world.spawn(() => {
      physics2d.useDynamicBody();
      physics2d.useBoxCollider({ w: 16, h: 32 });
    }, still);
    await world.advance(2);
    expect(heard).toEqual(expect.arrayContaining(["static onContact", "static onEnter"]));
  });

  it("a kinematic block goes through a still 2D hero", async () => {
    says(PAGES, THROUGH, THROUGH_FR);
    const world = await open();
    await world.floor();
    const hero = await world.spawn(
      () => {
        stillHero();
        physics2d.useBoxCollider({ w: 16, h: 32 });
      },
      { at: [0, 0] },
    );
    let drive: physics2d.KinematicBodyHandle | undefined;
    const block = await world.spawn(
      () => {
        drive = physics2d.useKinematicBody();
        physics2d.useBoxCollider({ w: 16, h: 32 });
      },
      { at: [40, 0] },
    );
    await world.advance(10);
    drive?.setVelocity(-60, 0);
    await world.advance(80);
    expect(world.at(block).x).toBeLessThan(-30);
    expect(world.at(hero).x).toBeCloseTo(0, 1);
  });

  it("2D scale moves a body, not its size", async () => {
    says(
      GUIDE,
      [
        "A collider takes no scale, neither of the actor nor of its parent. The picture takes it. Multiply the sizes instead. The place does follow the parent.",
      ],
      [
        "Un collider ne prend aucune échelle, ni celle de l'acteur, ni celle de son parent. L'image la prend. Multipliez les tailles. La place, elle, suit le parent.",
      ],
    );
    const world = await open();
    const holder = await world.spawn(() => useTransform(), { at: [100, 200], scale: [3, 3] });
    const bodies = [
      () => physics2d.useStaticBody(),
      () => physics2d.useKinematicBody(),
      () => physics2d.useDynamicBody({ gravityScale: 0 }),
    ];
    /** A 10 by 10 box, then its place, its half height and the scale of its picture. */
    const made = async (body: () => unknown, place: Place) => {
      let node: ReturnType<typeof useTransform> | undefined;
      const id = await world.spawn(() => {
        node = useTransform();
        body();
        physics2d.useBoxCollider({ w: 10, h: 10 });
      }, place);
      await world.advance(2);
      const { x, y } = world.at(id);
      const hit = physics2d.castRay(world.physics, {
        origin: { x, y: y - 50 },
        direction: { x: 0, y: 1 },
        maxDist: 100,
      });
      return [x, y, 50 - (hit?.distance ?? Number.NaN), node?.world.scaleX];
    };
    const near = (value: number) => expect.closeTo(value, 3);
    for (const [index, body] of bodies.entries()) {
      const own = 100 * index;
      expect(await made(body, { at: [own, 0], scale: [3, 3] })).toEqual([
        near(own),
        near(0),
        near(5),
        3,
      ]);
      const local = 10 + 40 * index;
      expect(await made(body, { at: [local, 0], parent: { entityId: holder } })).toEqual([
        near(100 + 3 * local),
        near(200),
        near(5),
        3,
      ]);
    }
  });

  it("2D moveTo is in world numbers", async () => {
    says(
      GUIDE,
      ["`moveTo` of a kinematic body takes world numbers, under a parent too."],
      ["`moveTo` d'un corps cinématique prend des unités monde, sous un parent aussi."],
    );
    const world = await open();
    const holder = await world.spawn(() => useTransform(), { at: [100, 0], scale: [3, 3] });
    let drive: physics2d.KinematicBodyHandle | undefined;
    let node: ReturnType<typeof useTransform> | undefined;
    let own: EntityId | undefined;
    await world.spawn(
      () => {
        own = useEntityId();
        node = useTransform();
        drive = physics2d.useKinematicBody();
        physics2d.useBoxCollider({ w: 10, h: 10 });
      },
      { at: [10, 0], parent: { entityId: holder } },
    );
    await world.advance(2);
    drive?.moveTo(200, 10);
    await world.advance(2);
    if (own === undefined) throw new Error("no actor");
    expect(world.at(own)).toEqual({
      x: expect.closeTo(200, 3),
      y: expect.closeTo(10, 3),
      rotation: 0,
    });
    expect([node?.world.x, node?.world.y]).toEqual([expect.closeTo(200, 3), expect.closeTo(10, 3)]);
  });
});
