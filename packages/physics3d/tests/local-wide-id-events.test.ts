/** The local backend delivers collider ids above 65,535 whole. */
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
  const frame = () => {
    hooks.get("engine:before-update")?.(1 / 60);
    hooks.get("engine:update")?.(0);
    return physics.getCollisionContacts().map((c) => ({ ...c }));
  };
  return { physics, frame };
}

describe("collider ids on the local backend", () => {
  it("local mode delivers collider ids above 65,535 whole", () => {
    const { physics, frame } = openLocal();
    const ids = new Map<EntityId, number>();
    const add = (slot: number, place: number, colliderId: number): EntityId => {
      const id = createEntityId(slot, 0);
      physics.createBody(id, { initialPosition: { x: place * 10, y: 0, z: 0 } });
      physics.addCollider(id, { shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 }, colliderId });
      ids.set(id, colliderId);
      return id;
    };
    const wide = [65_535, 65_536, 65_543, 0xfffffffe];
    const pairs = [
      [65_535, 65_536],
      [65_536, 65_535],
      [65_543, 0xfffffffe],
      [0xfffffffe, 65_543],
    ] as const;
    const movers = pairs.map(([first, second], place) => {
      add(2 * place + 1, place, first);
      return add(2 * place + 2, place, second);
    });

    const starts = frame();
    for (const mover of movers) physics.setBodyState(mover, { position: { y: 100 } });
    const ends = frame();

    for (const [batch, started] of [
      [starts, true],
      [ends, false],
    ] as const) {
      expect(batch.map((c) => [c.started, c.aColliderId, c.bColliderId])).toEqual(
        batch.map((c) => [started, ids.get(c.entityA), ids.get(c.entityB)]),
      );
      expect(batch).toHaveLength(4);
      expect(new Set(batch.map((c) => c.aColliderId))).toEqual(new Set(wide));
      expect(new Set(batch.map((c) => c.bColliderId))).toEqual(new Set(wide));
    }
  });
});
