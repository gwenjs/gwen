import type { PrefabInit, TransformRef2D, TransformRef3D } from "@gwenjs/schema";
import { readInterpolatedTransform2D, transformPairOf } from "../../src/engine/transform-pair";
import { defineActor, useEntityId } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";
import { componentStaging } from "../../src/engine/chunk-lanes";
import { NUMERIC_ACCESSOR_HANDLERS, Types, computeSchemaLayout } from "../../src/schema";
import { StringPoolManager } from "../../src/utils/string-pool";
import { useEngine } from "../../src/engine/engine-local";
import { componentRegistryFor } from "../../src/engine/engine-component-registry";
import type { EntityId } from "../../src/engine/engine-api";
import { unwrapEngine } from "../../src/engine/engine-local";
import type { WasmBridgeImpl } from "../../src/bridge/wasm-bridge";
import { createEntityId, entityGeneration, entityIndex } from "../../src/types/entity";
import { defineSystem, onUpdate, useQuery } from "../../src/system/runtime/define-system";
import { useComponentLookup } from "../../src/system/runtime/use-component-lookup";
import { TweenPlugin } from "../../src/tween/engine-plugin";
import { useTween } from "../../src/tween/runtime/use-tween";
import type { RealEngineHandle } from "../../tests/integration-wasm/harness";
import type { AllocPathName } from "./evaluate-alloc-gate";
import type { AllocScenario } from "./measure";
import { Follower, Position, Velocity } from "../fixtures/system-iteration.components";
import { Mover } from "../fixtures/system-iteration.optimized";

/** Both lanes of the NULL entity reference. */
const NULL_LANE = 4_294_967_295;

/** Read from the gate tests so per-frame stores stay observable. */
let sink = 0;

export function readAllocSink(): number {
  return sink;
}

export interface ScenarioOptions {
  /** One fresh object per entity per frame, stored so V8 cannot drop it. */
  extraObject?: boolean;
}

function spawnEngineEntities(
  handle: RealEngineHandle,
  entities: number,
  withMotion: boolean,
): void {
  const { engine } = handle;
  for (let i = 0; i < entities; i++) {
    const id = engine.createEntity();
    if (!withMotion) continue;
    engine.addComponent(id, Position, { x: i, y: 0 });
    engine.addComponent(id, Velocity, { vx: 1, vy: 0 });
  }
}

function spawnBridgeEntities(
  handle: RealEngineHandle,
  entities: number,
): {
  typeIds: number[];
  posType: number;
  ids: EntityId[];
} {
  const { bridge } = handle;
  const posType = bridge.registerComponent(new Uint8Array([0, 0]));
  const velType = bridge.registerComponent(new Uint8Array([0, 0]));
  const typeIds = [posType, velType];
  const bytes = new Uint8Array(8);
  const ids: EntityId[] = Array.from({ length: entities });
  for (let i = 0; i < entities; i++) {
    const created = bridge.createEntity();
    bridge.addComponent(created.index, created.generation, posType, bytes);
    bridge.addComponent(created.index, created.generation, velType, bytes);
    bridge.updateEntityArchetype(created.index, typeIds);
    ids[i] = createEntityId(created.index, created.generation);
  }
  return { typeIds, posType, ids };
}

interface StagedMotion {
  bridge: WasmBridgeImpl;
  view: DataView;
  posType: number;
  velType: number;
}

function stagedMotion(engine: ReturnType<typeof useEngine>): StagedMotion {
  const real = unwrapEngine(engine);
  const bridge = real.tryInject("wasm:bridge");
  if (!bridge) throw new Error("[ALLOC GATE] wasm bridge missing");
  return {
    bridge,
    view: componentStaging(real, () => bridge.componentStagingPtr()),
    posType: componentRegistryFor(real).getOrRegister(Position),
    velType: componentRegistryFor(real).getOrRegister(Velocity),
  };
}

function stepPositionX(motion: StagedMotion, id: EntityId, dt: number): void {
  const slot = entityIndex(id);
  const generation = entityGeneration(id);
  motion.bridge.readComponentStaged(slot, generation, motion.posType);
  const x = motion.view.getFloat32(0, true);
  motion.view.setFloat32(0, x + dt, true);
  motion.bridge.writeComponentStaged(slot, generation, motion.posType);
}

function updateSystem(extraObject: boolean): AllocScenario {
  return {
    name: "update.system",
    async build(handle, entities) {
      spawnEngineEntities(handle, entities, true);
      const slots: Array<{ n: number } | null> | null = extraObject
        ? Array.from({ length: entities })
        : null;
      const system = defineSystem("alloc-update-system", () => {
        const query = useQuery([Position, Velocity]);
        onUpdate((dt) => {
          let index = 0;
          for (const chunk of query) {
            const pos = chunk.get(Position);
            const vel = chunk.get(Velocity);
            for (let row = 0; row < chunk.count; row++) {
              const x = pos.x[row] ?? 0;
              const vx = vel.vx[row] ?? 0;
              pos.x[row] = x + vx * dt;
              if (slots) slots[index] = { n: index };
              index += 1;
            }
          }
          sink = index;
        });
      });
      await handle.engine.use(system());
      // f32 reads allocate heap numbers until V8 optimizes this system.
      // The gate's 8 warmup frames still land in that cold window (~68KB).
      // These frames finish first, so the sample is the steady state.
      await handle.advance(400, 1 / 60);
    },
  };
}

interface SpawnProps {
  x: number;
  y: number;
}

/** Given to every `acquire`: one object, so the driver itself allocates nothing. */
const SPAWN_PROPS: SpawnProps = { x: 3, y: 4 };

/**
 * A pool that acquires `entities` actors one frame and releases them the next. With `init`, the
 * prefab writes each spawn from the props. With `placed`, one place object made once is given to
 * every `acquire`, its `at[0]` written before each one.
 */
function poolCycle(
  name: AllocPathName,
  init?: PrefabInit<SpawnProps, typeof Position>,
  placed = false,
): AllocScenario {
  return {
    name,
    async build(handle, entities) {
      const slot = { def: Position, defaults: { x: 0, y: 0 } };
      const prefab = definePrefab([slot], init === undefined ? undefined : { init });
      // Pool alone: twice the acquired count keeps the pool below its 80%
      // usage warning, and no actor onUpdate means no per-handler hook
      // closure (update.actor already measures that dispatch cost).
      const actor = defineActor("alloc-pool-actor", prefab, (_props: SpawnProps) => {});
      const poolDef = defineActorPool(actor, { size: 2 * entities });
      await handle.engine.use(actor._plugin);
      await handle.engine.use(poolDef.plugin);
      const held: EntityId[] = Array.from({ length: entities });
      // Whole numbers: a fraction that crosses into WASM allocates.
      const at: [number, number] = [0, 0];
      const place = { at };
      const system = defineSystem("alloc-pool-driver", () => {
        const pool = useActorPool(poolDef);
        let frame = 0;
        onUpdate(() => {
          if ((frame & 1) === 0) {
            if (placed) {
              for (let i = 0; i < entities; i++) {
                at[0] = i;
                held[i] = pool.acquire(SPAWN_PROPS, place);
              }
            } else {
              for (let i = 0; i < entities; i++) held[i] = pool.acquire(SPAWN_PROPS);
            }
          } else {
            for (let i = 0; i < entities; i++) pool.release(held[i]!);
          }
          frame += 1;
          sink = frame;
        });
      });
      await handle.engine.use(system());
      if (init === undefined && !placed) return;
      // Three frames end on an acquire, the fourth releases: the pair count stays whole.
      await handle.advance(3, 1 / 60);
      const written = handle.engine.getComponent(held[0]!, Position);
      if (init !== undefined && (written?.x !== SPAWN_PROPS.x || written.y !== SPAWN_PROPS.y)) {
        throw new Error(`[ALLOC GATE] ${name}: init did not write the acquired actor`);
      }
      const last = entityIndex(held[entities - 1]!);
      if (placed && handle.bridge.engine().get_entity_local_x?.(last) !== entities - 1) {
        throw new Error(`[ALLOC GATE] ${name}: the place did not move the acquired actor`);
      }
      await handle.advance(1, 1 / 60);
    },
  };
}

export function createScenario(path: AllocPathName, options?: ScenarioOptions): AllocScenario {
  switch (path) {
    case "frame.empty":
      return {
        name: path,
        async build(handle, entities) {
          spawnEngineEntities(handle, entities, false);
          sink = entities;
        },
      };
    case "update.system":
      return updateSystem(options?.extraObject === true);
    case "update.system.optimized":
      return {
        name: path,
        async build(handle, entities) {
          spawnEngineEntities(handle, entities, true);
          await handle.engine.use(Mover());
          // Same cold window as update.system: the 8 gate warmup frames are not enough.
          await handle.advance(400, 1 / 60);
          sink = entities;
        },
      };
    case "update.lookup.follow":
      return {
        name: path,
        async build(handle, entities) {
          const { engine } = handle;
          const target = engine.createEntity();
          engine.addComponent(target, Position, { x: 3, y: 4 });
          const ref = { index: entityIndex(target), generation: entityGeneration(target) };
          for (let i = 0; i < entities; i++) {
            const id = engine.createEntity();
            engine.addComponent(id, Position, { x: i, y: 0 });
            engine.addComponent(id, Follower, { target: ref });
          }
          const system = defineSystem("alloc-lookup-follow", () => {
            const followers = useQuery([Follower, Position]);
            const lookup = useComponentLookup(Position);
            onUpdate(() => {
              let moved = 0;
              for (const chunk of followers) {
                for (let row = 0; row < chunk.count; row++) {
                  const refs = chunk.get(Follower).target;
                  const at = lookup.locate(
                    refs.index[row] ?? NULL_LANE,
                    refs.generation[row] ?? NULL_LANE,
                  );
                  if (at < 0) continue;
                  const pos = chunk.get(Position);
                  pos.x[row] = lookup.columns.x[at] ?? 0;
                  pos.y[row] = lookup.columns.y[at] ?? 0;
                  moved += 1;
                }
              }
              sink = moved;
            });
          });
          await handle.engine.use(system());
          // Same cold window as update.system: the 8 gate warmup frames are not enough.
          await handle.advance(400, 1 / 60);
          if (sink !== entities) {
            throw new Error(
              "[ALLOC GATE] update.lookup.follow: followers did not find their target",
            );
          }
        },
      };
    case "update.actor":
      return {
        name: path,
        async build(handle, entities) {
          const prefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);
          const motion = stagedMotion(handle.engine);
          const actor = defineActor("alloc-update-actor", prefab, () => {
            const id = useEntityId();
            onUpdate((dt) => {
              stepPositionX(motion, id, dt);
            });
          });
          await handle.engine.use(actor._plugin);
          for (let i = 0; i < entities; i++) actor._plugin.spawn();
          sink = entities;
        },
      };
    case "query.raw":
      return {
        name: path,
        async build(handle, entities) {
          const { typeIds } = spawnBridgeEntities(handle, entities);
          const found = handle.bridge.queryEntitiesRaw(typeIds);
          if (found !== entities) {
            throw new Error(
              `[ALLOC GATE] query.raw fixture matched ${found}, expected ${entities}`,
            );
          }
          handle.bridge.forEachQueryResultRaw(typeIds, () => {});
          const onEntity = (index: number) => {
            sink += index;
          };
          const system = defineSystem("alloc-query-raw", () => {
            onUpdate(() => {
              handle.bridge.forEachQueryResultRaw(typeIds, onEntity);
            });
          });
          await handle.engine.use(system());
        },
      };
    case "query.entities":
      return {
        name: path,
        async build(handle, entities) {
          const { typeIds } = spawnBridgeEntities(handle, entities);
          const system = defineSystem("alloc-query-entities", () => {
            onUpdate(() => {
              sink = handle.bridge.queryEntities(typeIds).length;
            });
          });
          await handle.engine.use(system());
        },
      };
    case "bulk.query":
      return {
        name: path,
        async build(handle, entities) {
          const { typeIds, posType } = spawnBridgeEntities(handle, entities);
          const system = defineSystem("alloc-bulk-query", () => {
            onUpdate(() => {
              const result = handle.bridge.queryReadBulk(typeIds, posType, 2);
              const data = result.data;
              if (result.entityCount > 0) data[0] = (data[0] ?? 0) + 1;
              handle.bridge.queryWriteBulk(result.slots, result.gens, posType, data);
              sink = result.entityCount;
            });
          });
          await handle.engine.use(system());
        },
      };
    case "bulk.components":
      return {
        name: path,
        async build(handle, entities) {
          const { posType, ids } = spawnBridgeEntities(handle, entities);
          const system = defineSystem("alloc-bulk-components", () => {
            onUpdate(() => {
              const data = handle.bridge.readComponentsBulk(ids, posType, 8);
              if (data.length > 0) data[0] = (data[0] ?? 0) + 1;
              handle.bridge.writeComponentsBulk(ids, posType, data);
              sink = data.length;
            });
          });
          await handle.engine.use(system());
        },
      };
    case "pool.cycle":
      return poolCycle(path);
    case "pool.cycle.init.patch":
      return poolCycle(path, (props, set) => {
        set(Position, { x: props.x, y: props.y });
      });
    case "pool.cycle.init.row":
      return poolCycle(path, (props, set) => {
        const row = set.row(Position);
        row.x = props.x;
        row.y = props.y;
      });
    case "pool.cycle.place":
      return poolCycle(path, undefined, true);
    case "tween.tick":
      return {
        name: path,
        async build(handle, entities) {
          await handle.engine.use(TweenPlugin({ poolSize: entities }));
          const system = defineSystem("alloc-tween-tick", () => {
            const handles: Array<{ readonly value: number }> = Array.from({ length: entities });
            for (let i = 0; i < entities; i++) {
              const tween = useTween<number>({ duration: 10_000, loop: true });
              if (tween === null) {
                throw new Error("[ALLOC GATE] tween.tick: tween pool dropped a slot");
              }
              tween.play({ from: 0, to: 1 });
              handles[i] = tween;
            }
            onUpdate(() => {
              let sum = 0;
              for (let i = 0; i < handles.length; i++) sum += handles[i]!.value;
              sink = sum;
            });
          });
          await handle.engine.use(system());
        },
      };
    case "render.interpolate2d":
      return {
        name: path,
        physicsHz: 30,
        async build(handle, entities) {
          const wasm = handle.bridge.engine();
          for (let i = 0; i < entities; i += 1) {
            const id = handle.engine.createEntity();
            wasm.add_entity_transform(entityIndex(id), i, 0, 0, 1, 1);
          }
          const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
          handle.engine.hooks.hook("engine:render", (alpha: number) => {
            const pair = transformPairOf(handle.engine);
            if (pair === null) return;
            for (let slot = 0; slot < entities; slot += 1) {
              if (readInterpolatedTransform2D(pair, slot, alpha, out)) sink = out.x;
            }
          });
        },
      };
    case "render.reader2d":
      return {
        name: path,
        physicsHz: 30,
        async build(handle, entities) {
          const wasm = handle.bridge.engine();
          const reader = handle.engine.inject("transform:2d");
          const refs: TransformRef2D[] = [];
          for (let i = 0; i < entities; i += 1) {
            const id = handle.engine.createEntity();
            wasm.add_entity_transform(entityIndex(id), i, 0, 0, 1, 1);
            refs.push(reader.track(id));
          }
          const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
          handle.engine.hooks.hook("engine:render", () => {
            for (let i = 0; i < refs.length; i += 1) {
              if (reader.read(refs[i]!, out)) sink = out.x;
            }
          });
        },
      };
    case "render.reader3d":
      return {
        name: path,
        physicsHz: 30,
        async build(handle, entities) {
          const wasm = handle.bridge.engine();
          const reader = handle.engine.inject("transform:3d");
          const refs: TransformRef3D[] = [];
          for (let i = 0; i < entities; i += 1) {
            const id = handle.engine.createEntity();
            wasm.transform3d_add(entityIndex(id), i, 0, 0, 0, 0, 0, 1, 1, 1, 1);
            refs.push(reader.track(id));
          }
          const out = {
            x: 0,
            y: 0,
            z: 0,
            qx: 0,
            qy: 0,
            qz: 0,
            qw: 1,
            scaleX: 1,
            scaleY: 1,
            scaleZ: 1,
          };
          handle.engine.hooks.hook("engine:render", () => {
            for (let i = 0; i < refs.length; i += 1) {
              const ref = refs[i];
              if (ref !== undefined && reader.read(ref, out)) sink = out.x;
            }
          });
        },
      };
    case "entity.index":
      return {
        name: path,
        async build(handle, entities) {
          const system = defineSystem("alloc-entity-index", () => {
            const ids: EntityId[] = Array.from({ length: entities });
            for (let i = 0; i < entities; i++) ids[i] = handle.engine.createEntity();
            onUpdate(() => {
              let sum = 0;
              for (let i = 0; i < ids.length; i++) sum += entityIndex(ids[i]!);
              sink = sum;
            });
          });
          await handle.engine.use(system());
        },
      };
    case "schema.numeric":
      return {
        name: path,
        async build(handle, entities) {
          const layout = computeSchemaLayout({
            a: Types.i32,
            b: Types.u32,
            c: Types.f32,
            d: Types.f64,
          });
          const strings = new StringPoolManager();
          const buffer = new ArrayBuffer(layout.byteLength * entities);
          const views: DataView[] = Array.from({ length: entities });
          for (let i = 0; i < entities; i++) {
            views[i] = new DataView(buffer, i * layout.byteLength, layout.byteLength);
          }
          const record = { a: -70000, b: 4000000000, c: 0.5, d: 0.1 };
          const handlers = NUMERIC_ACCESSOR_HANDLERS; // reads by the handlers `deserialize` uses: it would allocate the result
          const system = defineSystem("alloc-schema-numeric", () => {
            onUpdate(() => {
              let sum = 0;
              for (let i = 0; i < views.length; i++) {
                const view = views[i]!;
                record.a = i;
                layout.serialize(record, view, strings);
                sum += handlers.getInt32.get(view, 0) + handlers.getUint32.get(view, 4);
                sum += handlers.getFloat32.get(view, 8) + handlers.getFloat64.get(view, 12);
              }
              sink = sum;
            });
          });
          await handle.engine.use(system());
        },
      };
    default: {
      const neverPath: never = path;
      throw new Error(`[ALLOC GATE] ${String(neverPath)}: no recorded threshold`);
    }
  }
}
