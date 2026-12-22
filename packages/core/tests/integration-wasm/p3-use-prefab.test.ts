/**
 * `usePrefab(P).spawn(props)` spawns like an actor: `init` gets the props, `set.at` places the
 * node, the scope of the handle owns the entity and a scene factory is refused. Real WASM.
 */
import { getCurrentScope } from "@gwenjs/kit";
import { describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";
import type { GwenErrorPayload, IGwenScope } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import { definePrefab, usePrefab } from "../../src/actor/index";
import type { PrefabHandle } from "../../src/actor/index";
import { actorTablesFor } from "../../src/actor/runtime/actor-context";
import { defineSystem, useQuery } from "../../src/system/index";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Pos = defineComponent({
  name: "P3UsePos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});
const Vel = defineComponent({
  name: "P3UseVel",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const Marker = defineComponent({
  name: "P3UseMarker",
  schema: { v: Types.f32 },
  defaults: { v: 0 },
});

const Tile = definePrefab([Pos]);
type TileHandle = PrefabHandle<readonly [typeof Pos]>;

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine<T>(body: (handle: RealEngineHandle) => Promise<T>): Promise<T> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 256 });
  try {
    await handle.advance(0, STEP);
    return await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** Starts `scene` and returns a function that leaves it for an empty scene. */
async function enter(
  handle: RealEngineHandle,
  scene: SceneFactory,
): Promise<() => Promise<void>> {
  const out = `${scene.sceneName}Out`;
  const Out = defineScene(out, () => {});
  await startScenes(
    handle.engine,
    (registry) => {
      registry.register(scene);
      registry.register(Out);
    },
    scene.sceneName,
  );
  const nav = handle.engine.tryInject("scenes");
  if (nav === undefined) throw new Error("no navigator");
  return async () => {
    await nav.replace(out, {});
  };
}

/** A system scope of `handle`, so a test can dispose a scope at the point it chooses. */
async function systemScope<T>(
  handle: RealEngineHandle,
  name: string,
  setup: () => T,
): Promise<{ scope: IGwenScope; value: T }> {
  const built: { scope: IGwenScope; value: T }[] = [];
  await handle.engine.use(
    defineSystem(name, () => {
      const scope = getCurrentScope();
      if (scope !== null) built.push({ scope, value: setup() });
    })(),
  );
  const first = built[0];
  if (first === undefined) throw new Error("the system factory did not run");
  return first;
}

/** What `run` returned, or the thrown error as text, so that a test can assert it. */
function outcome<T>(run: () => T): T | string {
  try {
    return run();
  } catch (error) {
    return String(error);
  }
}

/** The 2D node of `id` in the transform store: `none` when it has no node. */
function node(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.has_entity_transform?.(idx) !== true) return "none";
  return `${wasm.get_entity_world_x?.(idx)},${wasm.get_entity_world_y?.(idx)}`;
}

function alive(handle: RealEngineHandle, ids: readonly EntityId[]): boolean[] {
  return ids.map((id) => handle.engine.isAlive(id));
}

function ownedSizes(handle: RealEngineHandle): number[] {
  return [...actorTablesFor(handle.engine).ownedSets].map((set) => set.size);
}

describe("usePrefab spawn", () => {
  it("spawn passes props to init and set.at", () =>
    withEngine(async (handle) => {
      const { engine } = handle;
      const Placed = definePrefab(
        [
          { def: Pos, defaults: { x: 1, y: 2 } },
          { def: Vel, defaults: { x: 5 } },
        ],
        {
          init: (p: { x: number; y: number }, set) => {
            set(Pos, { x: p.x });
            set.at(p.x, p.y);
          },
        },
      );
      const read = (id: EntityId) => ({
        pos: engine.getComponent(id, Pos),
        vel: engine.getComponent(id, Vel),
        node: node(handle, id),
      });
      const withInit = outcome(() =>
        read(engine.run(() => usePrefab(Placed).spawn({ x: 3, y: 4 }))),
      );
      const plain = outcome(() => read(engine.run(() => usePrefab(Tile).spawn())));
      expect({ withInit, plain }).toEqual({
        withInit: { pos: { x: 3, y: 2 }, vel: { x: 5 }, node: "3,4" },
        plain: { pos: { x: 0, y: 0 }, vel: undefined, node: "none" },
      });
    }));

  it("an unwritten field keeps its default", () =>
    withEngine(async ({ engine }) => {
      const Moving = definePrefab([Pos, { def: Vel, defaults: { x: 7 } }], {
        init: (_p: { x: number }, set) => {
          set(Pos, { x: 5 });
        },
      });
      const id = engine.run(() => usePrefab(Moving).spawn({ x: 99 }));
      expect({ pos: engine.getComponent(id, Pos), vel: engine.getComponent(id, Vel) }).toEqual({
        pos: { x: 5, y: 0 },
        vel: { x: 7 },
      });
    }));
});

describe("usePrefab ownership", () => {
  it("leaving the scene destroys its tiles only", () =>
    withEngine(async (handle) => {
      const tiles: EntityId[] = [];
      const Room = defineScene("P3UsePrefabTiles", () => {
        const floor = usePrefab(Tile);
        const walls = usePrefab(Tile);
        onEnter(() => {
          tiles.push(floor.spawn(), floor.spawn(), walls.spawn());
        });
      });
      const leave = await enter(handle, Room);
      const loose = handle.engine.run(() => usePrefab(Tile)).spawn();
      const before = alive(handle, tiles);
      await leave();
      expect({
        before,
        after: alive(handle, tiles),
        loose: handle.engine.isAlive(loose),
      }).toEqual({ before: [true, true, true], after: [false, false, false], loose: true });
    }));

  it.runIf(__GWEN_DEV__)("dead ids are swept from the owned set", () =>
    withEngine(async (handle) => {
      const { engine } = handle;
      const handles: TileHandle[] = [];
      const Room = defineScene("P3UsePrefabSweep", () => {
        handles.push(usePrefab(Tile));
      });
      const leave = await enter(handle, Room);
      const spawn = (count: number): EntityId[] =>
        handles.flatMap((tile) => Array.from({ length: count }, () => tile.spawn()));
      // More ids than the sweep floor (64), all gone by the engine, not by the handle.
      for (const id of spawn(100)) engine.destroyEntity(id);
      // The set sweeps when it has doubled (64, then 128): the 29th spawn after the destroys sweeps.
      const live = spawn(29);
      const sizes = ownedSizes(handle);
      await leave();
      expect({ sizes, live: alive(handle, live).filter(Boolean).length }).toEqual({
        sizes: [29],
        live: 0,
      });
    }),
  );

  it.runIf(__GWEN_DEV__)("a sweep reached inside a loop still drops the dead ids", () =>
    withEngine(async (handle) => {
      const { engine } = handle;
      const { value: tile } = await systemScope(handle, "p3-use-prefab-loop-sweep", () =>
        usePrefab(Tile),
      );
      engine.addComponent(engine.createEntity(), Marker, { v: 0 });
      const query = engine.run(() => useQuery([Marker]));
      const dead = Array.from({ length: 64 }, () => tile.spawn());
      for (const id of dead) engine.destroyEntity(id);
      for (const _chunk of query) {
        tile.spawn();
        break;
      }
      expect(ownedSizes(handle)).toEqual([1]);
    }),
  );

  it("a despawned id is not destroyed again", async () => {
    const logged: string[] = [];
    const real = await createRealEngine({
      variant: "light",
      maxEntities: 256,
      logger: {
        providers: [
          {
            handle: (entry) => {
              if (entry.level === "error") logged.push(entry.message);
            },
          },
        ],
      },
    });
    const events: GwenErrorPayload[] = [];
    const off = real.engine.errors.on((event) => events.push(event));
    try {
      await real.advance(0, STEP);
      const handles: TileHandle[] = [];
      const ids: EntityId[] = [];
      const Room = defineScene("P3UsePrefabDespawn", () => {
        const tile = usePrefab(Tile);
        handles.push(tile);
        onEnter(() => {
          ids.push(tile.spawn(), tile.spawn(), tile.spawn());
        });
      });
      const leave = await enter(real, Room);
      const [gone, ...kept] = ids;
      if (gone === undefined) throw new Error("the scene spawned nothing");
      handles[0]?.despawn(gone);
      const reuser = real.engine.createEntity();
      await leave();
      expect({
        sameSlot: entityIndex(reuser) === entityIndex(gone),
        reuser: real.engine.isAlive(reuser),
        kept: alive(real, kept),
        logged,
        events: events.length,
      }).toEqual({ sameSlot: true, reuser: true, kept: [false, false], logged: [], events: 0 });
    } finally {
      off();
      await real.dispose();
    }
  });

  it("disposal spares the other engine", () =>
    withEngine((first) =>
      withEngine(async (second) => {
        const ids: EntityId[] = [];
        const roomOf = (name: string): SceneFactory =>
          defineScene(name, () => {
            const tile = usePrefab(Tile);
            onEnter(() => {
              ids.push(tile.spawn());
            });
          });
        const leave = await enter(first, roomOf("P3UsePrefabFirst"));
        await enter(second, roomOf("P3UsePrefabSecond"));
        const [mine, other] = ids;
        if (mine === undefined || other === undefined) throw new Error("a scene spawned nothing");
        await leave();
        expect({
          mine: first.engine.isAlive(mine),
          other: second.engine.isAlive(other),
        }).toEqual({ mine: false, other: true });
      }),
    ));

  it("spawns in one open loop are all released", () =>
    withEngine(async (handle) => {
      const { engine } = handle;
      engine.addComponent(engine.createEntity(), Marker, { v: 0 });
      const query = engine.run(() => useQuery([Marker]));
      const after = await systemScope(handle, "p3-use-prefab-after", () => usePrefab(Tile));
      const inside = await systemScope(handle, "p3-use-prefab-inside", () => usePrefab(Tile));
      const afterIds: EntityId[] = [];
      const insideIds: EntityId[] = [];
      for (const _chunk of query) {
        for (let i = 0; i < 100; i += 1) afterIds.push(after.value.spawn());
        for (let i = 0; i < 100; i += 1) insideIds.push(inside.value.spawn());
        inside.scope.dispose();
        break;
      }
      after.scope.dispose();
      expect({
        after: alive(handle, afterIds).filter(Boolean).length,
        inside: alive(handle, insideIds).filter(Boolean).length,
        total: engine.getStats().entityCount,
      }).toEqual({ after: 0, inside: 0, total: 1 });
    }));
});

describe("usePrefab spawn in a scene factory", () => {
  it("spawn in a scene factory is refused", () =>
    withEngine(async (handle) => {
      const { engine } = handle;
      let inits = 0;
      const Counted = definePrefab([Pos], {
        init: (p: { x: number }, set) => {
          inits += 1;
          set(Pos, { x: p.x });
        },
      });
      let code: unknown = "no throw";
      const Room = defineScene("P3UsePrefabFactory", () => {
        const tile = usePrefab(Counted);
        try {
          tile.spawn({ x: 1 });
        } catch (error) {
          code = error instanceof GwenError ? error.code : String(error);
        }
      });
      await enter(handle, Room);
      expect({ code, entities: engine.getStats().entityCount, inits }).toEqual({
        code: "CORE:SCENE_SPAWN_IN_FACTORY",
        entities: 0,
        inits: 0,
      });
    }));
});
