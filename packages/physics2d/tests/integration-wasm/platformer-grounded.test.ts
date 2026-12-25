/** The 2D grounded helper reads the foot box of an actor. Real WASM. */
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";

import * as actor from "#gwen/actor";
import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import * as system from "#gwen/system";
import { Types } from "@gwenjs/schema";
import * as entry from "../../src/index";
import { disposeWorlds, openEngine } from "../support/build-world";

const Marker = defineComponent({ name: "GroundedMarker", schema: { v: Types.u32 } });

afterEach(disposeWorlds);

/** The `@example` code of `createPlatformerGroundedSystem`, as its JSDoc writes it. */
function helperExample(): string {
  const source = readFileSync(new URL("../../src/systems.ts", import.meta.url), "utf8");
  const [head = ""] = source.split("export function createPlatformerGroundedSystem(");
  const doc = head.slice(head.lastIndexOf("/**")).replace(/^ \*( |$)/gm, "");
  const [, code] = /```typescript\n([\s\S]*?)```/.exec(doc) ?? [];
  if (code === undefined) throw new Error("no example");
  return code;
}

describe("the 2D grounded helper", () => {
  it("a foot box grounds the body, with no built-in id", async () => {
    const { handle } = await openEngine(64);
    const { engine } = handle;
    const gravity = { x: 0, y: -10 };
    await engine.use(entry.Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
    const physics = engine.inject("physics2d");
    const floor = engine.createEntity();
    physics.addRigidBody(floor, "fixed", 0, -0.5);
    physics.addBoxCollider(floor, 10, 0.5);

    let footId: number | undefined;
    const Player = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
      entry.useDynamicBody({ fixedRotation: true });
      entry.useBoxCollider({ w: 1, h: 1 });
      const foot = entry.useBoxCollider({ w: 0.8, h: 0.2, offsetY: -0.5, sensor: true });
      footId = foot.colliderId;
      return {};
    });
    await engine.use(Player._plugin);
    const id = engine.run(() => useActor(Player).spawn({ at: [0, 3] }));
    if (footId === undefined) throw new Error("no foot sensor");
    const grounded = entry.createPlatformerGroundedSystem({ physics, sensorId: footId });
    const advance = (frames: number) => handle.advance(frames, 1 / 60);

    await advance(2);
    const inTheAir = grounded.isGrounded(id);
    await advance(120);
    const atRest = grounded.isGrounded(id);
    physics.setLinearVelocity(id, 0, 8);
    await advance(20);
    const afterLeaving = grounded.isGrounded(id);

    expect([inTheAir, atRest, afterLeaving]).toEqual([false, true, false]);
    expect(Object.keys(entry)).not.toContain("SENSOR_ID_FOOT");
  });

  it("the helper example grounds its player", async () => {
    const { handle } = await openEngine(64);
    const { engine } = handle;
    // Default world: 50 units to the metre, gravity down the Y axis.
    await engine.use(entry.Physics2DPlugin({ maxEntities: 64 }));
    const physics = engine.inject("physics2d");
    const floor = engine.createEntity();
    physics.addRigidBody(floor, "fixed", 0, 100);
    physics.addBoxCollider(floor, 100, 8);

    // The example runs as written. The helper it makes is kept, to read it from here.
    const helpers: ReturnType<typeof entry.createPlatformerGroundedSystem>[] = [];
    const kept: typeof entry.createPlatformerGroundedSystem = (options) => {
      const helper = entry.createPlatformerGroundedSystem(options);
      helpers.push(helper);
      return helper;
    };
    const modules = new Map<string, object>([
      ["@gwenjs/physics2d", { ...entry, createPlatformerGroundedSystem: kept }],
      ["@gwenjs/core/actor", actor],
      ["@gwenjs/core/system", system],
    ]);
    const options = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 };
    const { outputText } = ts.transpileModule(helperExample(), { compilerOptions: options });
    const exported: { Player?: ReturnType<typeof defineActor> } = {};
    compileFunction(outputText, ["require", "exports", "PlayerPrefab"])(
      (name: string) => modules.get(name),
      exported,
      definePrefab([{ def: Marker, defaults: { v: 0 } }]),
    );
    const { Player } = exported;
    if (Player === undefined) throw new Error("the example exports no Player");
    await engine.use(Player._plugin);
    const id = engine.run(() => useActor(Player).spawn({ at: [0, 0] }));
    const grounded = () => helpers.map((helper) => helper.isGrounded(id));
    const advance = (frames: number) => handle.advance(frames, 1 / 60);

    await advance(2);
    const inTheAir = grounded();
    await advance(120);

    expect([inTheAir, grounded()]).toEqual([[false], [true]]);
    // At rest on the floor: its top is at 92, the capsule reaches 16 under the player.
    expect(physics.getPosition(id)?.y).toBeCloseTo(76, 0);
  });
});
