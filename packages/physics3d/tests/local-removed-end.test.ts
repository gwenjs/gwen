/** The local backend: a removed body ends its contacts once, with its own id. */
import { afterEach, describe, expect, it } from "vitest";
import { createEntityId, type EntityId } from "@gwenjs/schema";
import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";
import { Physics3DPlugin, type Physics3DAPI } from "../src/index";
import { fakeEngine } from "./support/fake-engine";
import { fakeBridge, fakeTable } from "./support/fake-table";

// No `physics3d_add_body`: the plugin simulates in TypeScript.
const table = { physics3d_init: () => {}, physics3d_step: () => {} };
const bridge = fakeBridge(fakeTable(table, { absent: ["physics3d_add_body"] }));

afterEach(() => clearActiveEngine());

const pair = (a: EntityId, b: EntityId): string => [String(a), String(b)].sort().join("+");

function openLocal() {
  const hooks = new Map<string, (dt: number) => void>();
  const provided: Physics3DAPI[] = [];
  const engine = fakeEngine({
    provide: (_name: string, api: Physics3DAPI) => void provided.push(api),
    hooks: {
      hook: (name: string, run: (dt: number) => void) => void hooks.set(name, run),
      callHook: () => undefined,
      callHookWith: (
        caller: (listeners: unknown[], args: unknown[]) => unknown,
        _name: string,
        args: unknown[],
      ) => caller([() => undefined], args),
    },
    tryInject: bridge.tryInject,
    isAlive: () => true,
    disposables: { add() {} },
  });
  setActiveEngine(engine);
  Physics3DPlugin().setup(engine);
  const [physics] = provided;
  if (physics === undefined) throw new Error("expected the physics3d service");
  const add = (id: EntityId): void => {
    physics.createBody(id);
    const shape = { type: "box" as const, halfX: 1, halfY: 1, halfZ: 1 };
    physics.addCollider(id, { shape, colliderId: 0 });
  };
  const step = (): void => hooks.get("engine:before-update")?.(1 / 60);
  const read = (): string[] => {
    hooks.get("engine:update")?.(0);
    const contacts = physics.getCollisionContacts();
    return contacts.map((c) => `${c.started} ${pair(c.entityA, c.entityB)}`);
  };
  const frame = (): string[] => (step(), read());
  return { physics, add, step, read, frame };
}

describe("the end of contact of a removed body, local backend", () => {
  it("a removed body ends once", () => {
    const { physics, add, frame } = openLocal();
    const [a, b] = [createEntityId(1, 0), createEntityId(2, 0)];
    add(a);
    add(b);
    expect(frame()).toEqual([`true ${pair(a, b)}`]);
    physics.removeBody(b);
    expect(frame()).toEqual([`false ${pair(a, b)}`]);
    expect(frame()).toEqual([]);
  });

  it("a reused slot ends the old pair", () => {
    const { physics, add, step, read, frame } = openLocal();
    const [a, b] = [createEntityId(1, 0), createEntityId(2, 0)];
    const [c, d] = [createEntityId(2, 1), createEntityId(2, 2)];
    add(a);
    add(b);
    frame();
    physics.removeBody(b);
    add(c);
    // A manual step rotates the owners before the frame's own step.
    physics.step(1 / 60);
    expect(frame()).toEqual([`false ${pair(a, b)}`, `true ${pair(a, c)}`]);
    // The same entity again.
    add(c);
    expect(frame()).toEqual([`false ${pair(a, c)}`, `true ${pair(a, c)}`]);
    // Recreated between the step and the read: the new body is found after the next step.
    step();
    physics.removeBody(c);
    add(d);
    expect(read()).toEqual([`false ${pair(a, c)}`]);
    expect(frame()).toEqual([`true ${pair(a, d)}`]);
  });
});
