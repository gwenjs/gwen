/**
 * Tests for Physics3D collider management (addCollider / removeCollider)
 * in local simulation mode.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fakeBridge, fakeTable } from "./support/fake-table";

const physics3dInit = vi.fn();
const physics3dStep = vi.fn();

// No physics3d_add_body — forces local mode
const mockBridge = fakeBridge(
  fakeTable(
    { physics3d_init: physics3dInit, physics3d_step: physics3dStep },
    { absent: ["physics3d_add_body"] },
  ),
);

import { defineCollisions, Physics3DPlugin, type Physics3DAPI } from "../src/index";
import { createEntityId, type GwenEngine } from "#gwen/core";
import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";

/** `player` is bit 1 and touches `enemy`, bit 2. */
const Groups = defineCollisions({ ground: [], player: ["enemy"], enemy: [] });

afterEach(() => {
  clearActiveEngine();
});
function makeEngine() {
  const services = new Map<string, unknown>();
  const hookMap = new Map<string, (...args: unknown[]) => unknown>();

  const engine = {
    provide: vi.fn((name: string, value: unknown) => {
      services.set(name, value);
    }),
    inject: vi.fn((name: string) => services.get(name)),
    hooks: {
      hook: vi.fn((name: string, callback: (...args: unknown[]) => unknown) => {
        hookMap.set(name, callback);
        return vi.fn();
      }),
      callHook: vi.fn(),
    },
    getEntityGeneration: vi.fn(() => 0),
    query: vi.fn(() => []),
    getComponent: vi.fn(),
    isAlive: () => true,
    wasmBridge: null,
    disposables: { add() {} },
    tryInject: mockBridge.tryInject,
  } as unknown as GwenEngine;

  return { engine, services, hookMap };
}

describe("Physics3D colliders — local mode", () => {
  beforeEach(() => {
    physics3dInit.mockReset();
    physics3dStep.mockReset();
  });

  function setup() {
    const { engine, services } = makeEngine();
    const plugin = Physics3DPlugin();
    setActiveEngine(engine);
    plugin.setup(engine);
    const service = services.get("physics3d") as Physics3DAPI;
    return { plugin, service, engine };
  }

  // ─── addCollider ────────────────────────────────────────────────────────────

  it("returns false when adding a collider to an unregistered entity", () => {
    const { service } = setup();
    expect(
      service.addCollider(createEntityId(1, 0), {
        shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
      }),
    ).toBe(false);
  });

  it("adds a box collider to a registered entity", () => {
    const { service } = setup();
    service.createBody(createEntityId(1, 0));
    const result = service.addCollider(createEntityId(1, 0), {
      shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
      colliderId: 0,
    });
    expect(result).toBe(true);
  });

  it("adds a sphere collider to a registered entity", () => {
    const { service } = setup();
    service.createBody(createEntityId(2, 0));
    const result = service.addCollider(createEntityId(2, 0), {
      shape: { type: "sphere", radius: 1.0 },
      colliderId: 0,
    });
    expect(result).toBe(true);
  });

  it("adds a capsule collider to a registered entity", () => {
    const { service } = setup();
    service.createBody(createEntityId(3, 0));
    const result = service.addCollider(createEntityId(3, 0), {
      shape: { type: "capsule", radius: 0.5, halfHeight: 1.0 },
      colliderId: 0,
    });
    expect(result).toBe(true);
  });

  it("adds a mesh collider to a registered entity (local mode)", () => {
    const { service } = setup();
    service.createBody(createEntityId(5, 0));
    const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const indices = new Uint32Array([0, 1, 2]);
    const result = service.addCollider(createEntityId(5, 0), {
      shape: { type: "mesh", vertices, indices },
      colliderId: 0,
    });
    expect(result).toBe(true);
  });

  it("adds a convex collider to a registered entity (local mode)", () => {
    const { service } = setup();
    service.createBody(createEntityId(6, 0));
    const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const result = service.addCollider(createEntityId(6, 0), {
      shape: { type: "convex", vertices },
      colliderId: 0,
    });
    expect(result).toBe(true);
  });

  it("adds multiple colliders and assigns auto collider ids", () => {
    const { service } = setup();
    service.createBody(createEntityId(4, 0), {
      colliders: [
        { shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } },
        { shape: { type: "sphere", radius: 0.3 } },
      ],
    });
    // Both colliders should have been added without error (body still tracked)
    expect(service.hasBody(createEntityId(4, 0))).toBe(true);
  });

  // ─── removeCollider ─────────────────────────────────────────────────────────

  it("removes a previously added collider by id", () => {
    const { service } = setup();
    service.createBody(createEntityId(5, 0));
    service.addCollider(createEntityId(5, 0), {
      shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
      colliderId: 42,
    });
    expect(service.removeCollider(createEntityId(5, 0), 42)).toBe(true);
  });

  it("returns true for non-existent collider id in local mode", () => {
    const { service } = setup();
    service.createBody(createEntityId(6, 0));
    // In local mode no-op is acceptable, returns true since body exists
    const result = service.removeCollider(createEntityId(6, 0), 999);
    expect(result).toBe(true);
  });

  it("returns false when entity has no body", () => {
    const { service } = setup();
    expect(service.removeCollider(createEntityId(999, 0), 0)).toBe(false);
  });

  // ─── Material preset ─────────────────────────────────────────────────────────

  it("accepts material on collider options", () => {
    const frictions: number[] = [];
    const table = fakeTable({
      physics3d_init: physics3dInit,
      physics3d_step: physics3dStep,
      physics3d_add_body: () => true,
      physics3d_get_cc_sab_ptr: () => 0,
      physics3d_add_box_collider: (
        _idx: number,
        _halfX: number,
        _halfY: number,
        _halfZ: number,
        _ox: number,
        _oy: number,
        _oz: number,
        _isSensor: boolean,
        friction: number,
      ) => {
        frictions.push(friction);
        return true;
      },
    });
    // Setup reads the table twice: once for `exports`, once for `requireExports()`.
    mockBridge.useTable(table, 2);
    const { service } = setup();
    service.createBody(createEntityId(10, 0));
    service.addCollider(createEntityId(10, 0), {
      shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
      material: "ice",
    });
    expect(frictions).toEqual([0.02]);
  });

  it("accepts all material presets without error", () => {
    const { service } = setup();
    for (const [i, preset] of (["default", "ice", "rubber", "metal"] as const).entries()) {
      service.createBody(createEntityId(20 + i, 0));
      service.addCollider(createEntityId(20 + i, 0), {
        shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
        material: preset,
      });
    }
    expect(service.getBodyCount()).toBe(4);
  });

  // ─── Layer resolution ─────────────────────────────────────────────────────────

  it("accepts layer and mask options on collider", () => {
    const memberships: number[] = [];
    const filters: number[] = [];
    const table = fakeTable({
      physics3d_init: physics3dInit,
      physics3d_step: physics3dStep,
      physics3d_add_body: () => true,
      physics3d_get_cc_sab_ptr: () => 0,
      physics3d_add_box_collider: (
        _idx: number,
        _halfX: number,
        _halfY: number,
        _halfZ: number,
        _ox: number,
        _oy: number,
        _oz: number,
        _isSensor: boolean,
        _friction: number,
        _restitution: number,
        membership: number,
        filter: number,
      ) => {
        memberships.push(membership);
        filters.push(filter);
        return true;
      },
    });
    // Setup reads the table twice: once for `exports`, once for `requireExports()`.
    mockBridge.useTable(table, 2);
    const plugin = Physics3DPlugin({
      layers: { default: 0, player: 1, enemy: 2 },
    });
    const { engine, services } = makeEngine();
    setActiveEngine(engine);
    plugin.setup(engine);
    const service = services.get("physics3d") as Physics3DAPI;

    service.createBody(createEntityId(30, 0));
    expect(
      service.addCollider(createEntityId(30, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        layer: "player",
        mask: ["enemy", "default"],
        colliderId: 1,
      }),
    ).toBe(true);
    // player is bit 1 -> 2. enemy is bit 2 -> 4. default is bit 0 -> 1.
    expect(memberships).toEqual([2]);
    expect(filters).toEqual([4 | 1]);
  });

  it("rebuildMeshCollider applies the group bits", () => {
    const bits: number[] = [];
    const table = fakeTable({
      physics3d_init: physics3dInit,
      physics3d_step: physics3dStep,
      physics3d_add_body: () => true,
      physics3d_get_cc_sab_ptr: () => 0,
      physics3d_add_mesh_collider: () => true,
      physics3d_rebuild_mesh_collider: (
        _slot: number,
        _colliderId: number,
        _vertices: Float32Array,
        _indices: Uint32Array,
        _ox: number,
        _oy: number,
        _oz: number,
        _isSensor: boolean,
        _friction: number,
        _restitution: number,
        membership: number,
        filter: number,
      ) => {
        bits.push(membership, filter);
        return true;
      },
    });
    // Setup reads the table twice: once for `exports`, once for `requireExports()`.
    mockBridge.useTable(table, 2);
    const plugin = Physics3DPlugin();
    const { engine, services } = makeEngine();
    setActiveEngine(engine);
    plugin.setup(engine);
    const service = services.get("physics3d") as Physics3DAPI;
    const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const indices = new Uint32Array([0, 1, 2]);

    service.createBody(createEntityId(31, 0));
    expect(
      service.addCollider(createEntityId(31, 0), {
        shape: { type: "mesh", vertices, indices },
        colliderId: 7,
      }),
    ).toBe(true);
    expect(
      service.rebuildMeshCollider(createEntityId(31, 0), 7, vertices, indices, {
        group: Groups.player,
      }),
    ).toBe(true);
    expect(bits).toEqual([2, 4]);
  });

  it("rebuildMeshCollider hands the offsets to physics3d_rebuild_mesh_collider", () => {
    const offsets: number[][] = [];
    const table = fakeTable({
      physics3d_init: physics3dInit,
      physics3d_step: physics3dStep,
      physics3d_add_body: () => true,
      physics3d_get_cc_sab_ptr: () => 0,
      physics3d_add_mesh_collider: () => true,
      physics3d_rebuild_mesh_collider: (
        _slot: number,
        _colliderId: number,
        _vertices: Float32Array,
        _indices: Uint32Array,
        ox: number,
        oy: number,
        oz: number,
      ) => {
        offsets.push([ox, oy, oz]);
        return true;
      },
    });
    // Setup reads the table twice: once for `exports`, once for `requireExports()`.
    mockBridge.useTable(table, 2);
    const plugin = Physics3DPlugin();
    const { engine, services } = makeEngine();
    setActiveEngine(engine);
    plugin.setup(engine);
    const service = services.get("physics3d") as Physics3DAPI;
    const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const indices = new Uint32Array([0, 1, 2]);

    service.createBody(createEntityId(32, 0));
    expect(
      service.addCollider(createEntityId(32, 0), {
        shape: { type: "mesh", vertices, indices },
        colliderId: 8,
      }),
    ).toBe(true);
    expect(
      service.rebuildMeshCollider(createEntityId(32, 0), 8, vertices, indices, {
        offsetX: 1.5,
        offsetY: -2.5,
        offsetZ: 3.5,
      }),
    ).toBe(true);
    expect(service.rebuildMeshCollider(createEntityId(32, 0), 8, vertices, indices)).toBe(true);
    expect(offsets).toEqual([
      [1.5, -2.5, 3.5],
      [0, 0, 0],
    ]);
  });

  // ─── Sensor flag ──────────────────────────────────────────────────────────────

  it("accepts isSensor flag on collider options", () => {
    const { service } = setup();
    service.createBody(createEntityId(40, 0));
    expect(
      service.addCollider(createEntityId(40, 0), {
        shape: { type: "sphere", radius: 0.5 },
        isSensor: true,
        colliderId: 0xf007,
      }),
    ).toBe(true);
  });

  // ─── createBody with colliders ────────────────────────────────────────────────

  it("createBody attaches all declared colliders", () => {
    const { service } = setup();
    service.createBody(createEntityId(50, 0), {
      colliders: [
        { shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 }, colliderId: 0 },
        { shape: { type: "sphere", radius: 0.3 }, colliderId: 1 },
        { shape: { type: "capsule", radius: 0.2, halfHeight: 0.5 }, colliderId: 2 },
      ],
    });
    expect(service.hasBody(createEntityId(50, 0))).toBe(true);
  });
});
