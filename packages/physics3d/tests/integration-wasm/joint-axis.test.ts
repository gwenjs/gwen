/**
 * The axis of the 3D slider and hinge, by `useJoint` and by the service: a missing field of a given
 * axis is 0, no axis and `{}` are the y axis, written zeros are sent as they are. A fixed base and a
 * load of 1 kg, no gravity. Real WASM.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { Vec3 } from "@gwenjs/math";

import { useJoint } from "../../src/composables/use-joint";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

type Kind = "prismatic" | "revolute";
type Axis = Partial<Vec3> | undefined;

const BOTH: readonly Kind[] = ["prismatic", "revolute"];
const WAYS = ["useJoint", "service"] as const;
const PUSH = { x: 1, y: 1, z: 1 };

/**
 * Pushes a slider, or turns a hinge, along x, y and z at once.
 * Returns the world axes the load moved on: `"x"`, `"y"`, `"xy"`...
 */
async function free(kind: Kind, way: (typeof WAYS)[number], axis: Axis): Promise<string> {
  const world = await openActorWorld(0);
  const { engine, physics } = world;
  const base = engine.createEntity();
  const load = engine.createEntity();
  physics.createBody(base, { kind: "fixed" });
  physics.createBody(load, { mass: 1 });
  physics.addCollider(load, { shape: { type: "sphere", radius: 0.5 } });
  const opts = { bodyA: base, bodyB: load, ...(axis && { axis }) };
  if (way === "useJoint") engine.run(() => useJoint({ type: kind, ...opts }));
  else if (kind === "prismatic") physics.addPrismaticJoint(opts);
  else physics.addRevoluteJoint(opts);
  if (kind === "prismatic") physics.setLinearVelocity(load, PUSH);
  else physics.setAngularVelocity(load, PUSH);
  await world.advance(30);
  const moved =
    kind === "prismatic" ? physics.getBodyState(load)?.position : physics.getAngularVelocity(load);
  return (["x", "y", "z"] as const).filter((at) => Math.abs(moved?.[at] ?? 0) > 0.1).join("");
}

/** One line per kind, way and axis: what stayed free. */
async function each(kinds: readonly Kind[], axes: readonly Axis[]): Promise<string[]> {
  const seen: string[] = [];
  for (const kind of kinds) {
    for (const way of WAYS) {
      for (const axis of axes) seen.push(`${kind} ${way}: ${await free(kind, way, axis)}`);
    }
  }
  return seen;
}

const wanted = (kinds: readonly Kind[], moves: readonly string[]) =>
  kinds.flatMap((kind) => WAYS.flatMap((way) => moves.map((on) => `${kind} ${way}: ${on}`)));

describe("the axis of a 3D joint", () => {
  afterEach(disposeActorWorlds);

  it("slider axis x", async () => {
    expect(await each(["prismatic"], [{ x: 1 }])).toEqual(wanted(["prismatic"], ["x"]));
  });

  it("hinge axis z", async () => {
    expect(await each(["revolute"], [{ z: 1 }])).toEqual(wanted(["revolute"], ["z"]));
  });

  it("no axis", async () => {
    expect(await each(BOTH, [undefined, { x: 1 }])).toEqual(wanted(BOTH, ["y", "x"]));
  });

  it("empty axis", async () => {
    expect(await each(BOTH, [{}, { z: 1 }])).toEqual(wanted(BOTH, ["y", "z"]));
  });

  it("zero axis", async () => {
    const zero = { x: 0, y: 0, z: 0 };
    // Rust reads an axis of zeros as x for a slider and as y for a hinge.
    expect(await each(BOTH, [zero, { x: 1, z: 0 }])).toEqual([
      ...wanted(["prismatic"], ["x", "x"]),
      ...wanted(["revolute"], ["y", "x"]),
    ]);
  });
});
