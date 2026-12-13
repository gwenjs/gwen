/** On real wasm, a placement made inside an open chunk loop lands once the entity exists. */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/types/entity.js";
import type { GwenPlugin } from "../../src/engine/engine-types";
import type { GwenEngine } from "../../src/engine/types/engine";
import { entityIndex } from "../../src/types/entity.js";
import {
  defineActor,
  definePrefab,
  useActor,
  useChildren,
  useTransform3D,
  type ChildrenHandle,
} from "../../src/actor/index";
import { defineLayout } from "../../src/actor/runtime/define-layout.js";
import { placeActor, placeGroup, placePrefab } from "../../src/actor/runtime/place.js";
import type { PlaceHandle } from "../../src/actor/runtime/types.js";
import { useLayout } from "../../src/actor/runtime/use-layout.js";
import { useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const FRAME = 1 / 60;

const Marker = defineComponent({
  name: "PlaceInLoopMarker",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const Body = defineComponent({
  name: "PlaceInLoopBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

interface Pinger {
  ping(): string;
}

/** An actor whose api answers `ping()` with `"pong"`. */
const Pong = defineActor(prefab, (): Pinger => ({ ping: () => "pong" }));

/** What `body` returned and threw inside the loop, and what the end of the loop threw. */
interface LoopRun<T> {
  inside: T | undefined;
  thrown: unknown;
  leave: unknown;
}

/** Open one chunk loop on `engine`, run `body` in it, then close the loop. */
function inOpenLoop<T>(engine: GwenEngine, body: () => T): LoopRun<T> {
  engine.addComponent(engine.createEntity(), Marker, { x: 0 });
  const query = engine.run(() => useQuery([Marker]));
  const run: LoopRun<T> = { inside: undefined, thrown: undefined, leave: undefined };
  try {
    for (const _chunk of query) {
      try {
        run.inside = body();
      } catch (error) {
        run.thrown = error;
      }
      break;
    }
  } catch (error) {
    run.leave = error;
  }
  return run;
}

function codeOf(error: unknown): unknown {
  if (error === undefined) return undefined;
  if (typeof error === "object" && error !== null && "code" in error) return error.code;
  return String(error);
}

/** The first error of the run: in the loop body, else at the end of the loop. */
function firstCode(run: LoopRun<unknown>): unknown {
  return codeOf(run.thrown ?? run.leave);
}

interface LoadRun<Refs> {
  refs: Refs;
  /** Code of the load rejection, else of the loop-end error, else `undefined`. */
  code: unknown;
}

/** Load a lazy layout inside an open loop, then read what the load and the loop end threw. */
async function loadInLoop<Refs extends Record<string, PlaceHandle<unknown>>>(
  engine: GwenEngine,
  factory: () => Refs,
  inLoop: (refs: Refs) => void = () => {},
): Promise<LoadRun<Refs>> {
  const layout = engine.run(() => useLayout(defineLayout(factory), { lazy: true }));
  let loading: Promise<void> = Promise.resolve();
  const run = inOpenLoop(engine, () => {
    loading = layout.load();
    inLoop(layout.refs);
  });
  let rejection: unknown;
  await loading.catch((error: unknown) => {
    rejection = error;
  });
  return { refs: layout.refs, code: codeOf(rejection) ?? firstCode(run) };
}

function defined<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing value");
  return value;
}

/** The entity id of a layout ref; throws when the layout did not fill it. */
function entityOf(ref: PlaceHandle<unknown> | undefined): EntityId {
  return defined(ref).entityId;
}

function pingOf(api: Pinger | undefined): string | undefined {
  return api?.ping();
}

function worldOf(handle: RealEngineHandle, id: EntityId): [number, number] {
  const wasm = handle.bridge.engine();
  return [wasm.get_entity_world_x(entityIndex(id)), wasm.get_entity_world_y(entityIndex(id))];
}

/** Build a real engine, run `body` on it, then dispose the engine. */
async function withEngine(
  body: (engine: GwenEngine, handle: RealEngineHandle) => Promise<void>,
): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(handle.engine, handle);
  } finally {
    await handle.dispose();
  }
}

async function install(engine: GwenEngine, ...defs: { readonly _plugin: GwenPlugin }[]) {
  for (const def of defs) await engine.use(def._plugin);
}

/** Spawn an actor outside any loop and return the `useChildren()` handle of its factory. */
async function parentKids(engine: GwenEngine): Promise<ChildrenHandle> {
  let kids: ChildrenHandle | undefined;
  const Parent = defineActor(prefab, () => {
    kids = useChildren();
    return {};
  });
  await install(engine, Parent, Pong);
  engine.run(() => useActor(Parent).spawn());
  return defined(kids);
}

describe("a placement inside a chunk loop", () => {
  it("placeGroup stores its transform on the live entity", () =>
    withEngine(async (engine, handle) => {
      const { refs, code } = await loadInLoop(engine, () => ({ g: placeGroup({ at: [1, 2] }) }));
      expect(code).toBeUndefined();
      const idx = entityIndex(entityOf(refs.g));
      expect(handle.bridge.engine().has_entity_transform(idx)).toBe(true);
    }));

  it("placePrefab stores its transform on the live entity", () =>
    withEngine(async (engine, handle) => {
      const { refs, code } = await loadInLoop(engine, () => ({
        tile: placePrefab(prefab, { at: [1, 2] }),
      }));
      expect(code).toBeUndefined();
      const idx = entityIndex(entityOf(refs.tile));
      expect(handle.bridge.engine().has_entity_transform(idx)).toBe(true);
    }));

  it("placeActor of an actor with useTransform3D gets its pose", () =>
    withEngine(async (engine, handle) => {
      const Actor = defineActor(prefab, () => {
        useTransform3D();
        return {};
      });
      await install(engine, Actor);
      const { refs, code } = await loadInLoop(engine, () => ({
        actor: placeActor(Actor, { at: [3, 4] }),
      }));
      expect(code).toBeUndefined();
      await handle.advance(1, FRAME);
      const id = entityOf(refs.actor);
      const has3d = handle.bridge.engine().transform3d_has(entityIndex(id));
      expect([has3d, worldOf(handle, id)]).toEqual([true, [3, 4]]);
    }));

  it("a child placed under a parent in the same loop follows the parent", () =>
    withEngine(async (engine, handle) => {
      const { refs, code } = await loadInLoop(engine, () => {
        const group = placeGroup({ at: [10, 20] });
        const tile = placePrefab(prefab, { at: [1, 2], parent: group });
        return { group, tile };
      });
      expect(code).toBeUndefined();
      await handle.advance(1, FRAME);
      expect(worldOf(handle, entityOf(refs.tile))).toEqual([11, 22]);
    }));

  it("moveTo before the loop ends moves the entity once it exists", () =>
    withEngine(async (engine, handle) => {
      const { refs, code } = await loadInLoop(
        engine,
        () => ({ g: placeGroup({ at: [1, 2] }) }),
        (loaded) => defined(loaded.g).moveTo([50, 60]),
      );
      expect(code).toBeUndefined();
      await handle.advance(1, FRAME);
      expect(worldOf(handle, entityOf(refs.g))).toEqual([50, 60]);
    }));

  it("moveTo on an entity that exists applies at once, on a pending one when the loop ends", () =>
    withEngine(async (engine, handle) => {
      const live = engine.run(() =>
        useLayout(defineLayout(() => ({ g: placeGroup({ at: [1, 1] }) }))),
      );
      const liveId = entityOf(live.refs.g);
      let liveWorld: [number, number] = [0, 0];
      const { refs, code } = await loadInLoop(
        engine,
        () => ({ g: placeGroup({ at: [1, 2] }) }),
        (loaded) => {
          defined(live.refs.g).moveTo([5, 6]);
          handle.bridge.engine().update_transforms();
          liveWorld = worldOf(handle, liveId);
          defined(loaded.g).moveTo([50, 60]);
        },
      );
      expect([code, liveWorld]).toEqual([undefined, [5, 6]]);
      await handle.advance(1, FRAME);
      expect(worldOf(handle, entityOf(refs.g))).toEqual([50, 60]);
    }));

  it("useChildren().add with a position, then moveTo, leaves the child at the new position", () =>
    withEngine(async (engine, handle) => {
      const kids = await parentKids(engine);
      const run = inOpenLoop(engine, () =>
        engine.run(() => {
          const child = kids.add(Pong, { at: [7, 8] });
          child.moveTo([9, 10]);
          return child.entityId;
        }),
      );
      expect(firstCode(run)).toBeUndefined();
      await handle.advance(1, FRAME);
      expect(worldOf(handle, defined(run.inside))).toEqual([9, 10]);
    }));

  it("the api of a placeActor handle is the factory result once the loop ends", () =>
    withEngine(async (engine) => {
      await install(engine, Pong);
      const { refs, code } = await loadInLoop(engine, () => ({
        pong: placeActor(Pong, { at: [0, 0] }),
      }));
      expect(code).toBeUndefined();
      expect(pingOf(defined(refs.pong).api)).toBe("pong");
    }));

  it("the api of a useChildren().add handle is the factory result once the loop ends", () =>
    withEngine(async (engine) => {
      const kids = await parentKids(engine);
      const run = inOpenLoop(engine, () => engine.run(() => kids.add(Pong)));
      const child = defined(run.inside);
      expect([firstCode(run), pingOf(child.api)]).toEqual([undefined, "pong"]);
    }));
});
