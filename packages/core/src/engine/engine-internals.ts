import type { ComponentDef, LiveQuery } from "../system/runtime/define-system";
import type { EntityId } from "./engine-api";
import type { GwenEngine } from "./engine-types.js";
import { CoreErrorCodes } from "./engine-errors.js";

interface EngineInternalOps {
  setDormant(id: EntityId, dormant: boolean): boolean;
  queryIds(components: readonly ComponentDef[]): readonly EntityId[];
  structuralCompares(): number;
  loopDepth(): number;
  flushing(): boolean;
  inFrame(): boolean;
  whenIdle(): Promise<void>;
}

const engineInternals = new WeakMap<object, EngineInternalOps>();

/** Register dormancy and query access for one engine object, including a plugin proxy. */
export function rememberEngineInternals(key: object, ops: EngineInternalOps): void {
  engineInternals.set(key, ops);
}

/**
 * Pool dormancy flag. Not part of {@link GwenEngine}.
 * False when `engine` is not a GWEN engine or `id` is not alive.
 * @internal
 */
export function setEntityDormant(engine: GwenEngine, id: EntityId, dormant: boolean): boolean {
  const ops = engineInternals.get(engine);
  if (!ops) return false;
  return ops.setDormant(id, dormant);
}

/**
 * Cached id list for one query. The same array object across a dormancy toggle and a later add.
 * @internal
 */
export function readLiveQueryIds(
  engine: GwenEngine,
  components: readonly ComponentDef[],
): readonly EntityId[] {
  const ops = engineInternals.get(engine);
  if (!ops) return [];
  return ops.queryIds(components);
}

/** Key comparisons made while queueing structural ops. Test seam only. @internal */
export function readStructuralCompares(engine: GwenEngine): number {
  const ops = engineInternals.get(engine);
  if (!ops) return -1;
  return ops.structuralCompares();
}

/** Open chunk-loop depth. Test seam only. @internal */
export function readLoopDepth(engine: GwenEngine): number {
  const ops = engineInternals.get(engine);
  if (!ops) return -1;
  return ops.loopDepth();
}

/** True while a chunk loop is open on this engine: structural ops wait for its end. @internal */
export function isChunkLoopOpen(engine: GwenEngine): boolean {
  return (engineInternals.get(engine)?.loopDepth() ?? 0) > 0;
}

/**
 * True while the outermost chunk loop of this engine applies its queue and runs the callbacks
 * deferred by it. False for a non-engine. @internal
 */
export function isChunkLoopFlushing(engine: GwenEngine): boolean {
  return engineInternals.get(engine)?.flushing() ?? false;
}

/** True while a frame is running. A hot swap waits for it. False for a non-engine. @internal */
export function readInFrame(engine: GwenEngine): boolean {
  return engineInternals.get(engine)?.inFrame() ?? false;
}

/** Resolves when the frame in flight has ended. At once for a non-engine. @internal */
export function whenFrameIdle(engine: GwenEngine): Promise<void> {
  return engineInternals.get(engine)?.whenIdle() ?? Promise.resolve();
}

/**
 * Update phase and the per-entity warning, keyed by the engine object.
 * Not a field or a method on a system or a plugin.
 */
type SystemFramePhase = "engine:before-update" | "engine:update" | "engine:after-update";

type PerEntityApi = "Query.each" | "useComponent" | "createLiveQuery";

const framePhases = new WeakMap<object, SystemFramePhase>();
const systemDepths = new WeakMap<object, number>();
const suppressDepths = new WeakMap<object, number>();
const warnedApis = new WeakMap<object, Set<PerEntityApi>>();
const queryEngines = new WeakMap<object, GwenEngine>();

/** Remember which engine owns this chunk query. `useActorQuery` reads it back. */
export function rememberQueryEngine(query: object, engine: GwenEngine): void {
  queryEngines.set(query, engine);
}

/** Engine passed to {@link rememberQueryEngine}, if this object is a chunk query. */
export function readQueryEngine(query: object): GwenEngine | undefined {
  return queryEngines.get(query);
}

/** Set the phase `Query.each` will report. `null` clears it. */
export function setFramePhase(engine: GwenEngine, phase: SystemFramePhase | null): void {
  if (phase === null) {
    framePhases.delete(engine);
    return;
  }
  framePhases.set(engine, phase);
}

/** One system hook, or one plugin update-phase hook, started. */
export function enterSystemDepth(engine: GwenEngine): void {
  systemDepths.set(engine, (systemDepths.get(engine) ?? 0) + 1);
}

/** Pair of {@link enterSystemDepth}. Extra calls stop at zero. */
export function leaveSystemDepth(engine: GwenEngine): void {
  const next = (systemDepths.get(engine) ?? 0) - 1;
  if (next <= 0) {
    systemDepths.delete(engine);
    return;
  }
  systemDepths.set(engine, next);
}

/** Hide the per-entity warning while `useActorQuery` calls `Query.each`. */
export function pushPerEntitySuppress(engine: GwenEngine): void {
  suppressDepths.set(engine, (suppressDepths.get(engine) ?? 0) + 1);
}

/** Pair of {@link pushPerEntitySuppress}. Extra calls stop at zero. */
export function popPerEntitySuppress(engine: GwenEngine): void {
  const next = (suppressDepths.get(engine) ?? 0) - 1;
  if (next <= 0) {
    suppressDepths.delete(engine);
    return;
  }
  suppressDepths.set(engine, next);
}

function perEntityMessage(api: PerEntityApi): string {
  return `${api} is per-entity; iterate the query by chunk (for (const chunk of query))`;
}

/**
 * Dev-only warning. Once per engine per api.
 * No-op in prod, outside a system update phase or a plugin's own update hook, or while suppressed.
 * Does not throw, stop the engine, or mark the event fatal.
 */
export function warnPerEntityPath(engine: GwenEngine, api: PerEntityApi): void {
  if (__GWEN_DEV__) {
    const phase = framePhases.get(engine);
    if (phase === undefined) return;
    if ((systemDepths.get(engine) ?? 0) === 0) return;
    if ((suppressDepths.get(engine) ?? 0) > 0) return;
    const seen = warnedApis.get(engine);
    if (seen?.has(api) === true) return;
    const next = seen ?? new Set<PerEntityApi>();
    if (seen === undefined) warnedApis.set(engine, next);
    next.add(api);
    const context: Record<string, unknown> = {};
    context.api = api;
    context.phase = phase;
    context.frame = engine.frameCount;
    engine.errors.emit({
      level: "warning",
      code: CoreErrorCodes.QUERY_PER_ENTITY_PATH,
      source: "core",
      message: perEntityMessage(api),
      context,
    });
  }
}

/**
 * Dev-only. Wrap a live query so that making an iterator runs {@link warnPerEntityPath}.
 * The warning comes at iterator creation: a query made in `setup` and iterated in a hook warns,
 * and so does an empty one. Creating the query does not warn. Returns `query` itself in prod.
 * @internal
 */
export function watchLiveQuery<T>(engine: GwenEngine, query: LiveQuery<T>): LiveQuery<T> {
  if (__GWEN_DEV__) {
    return {
      [Symbol.iterator]() {
        warnPerEntityPath(engine, "createLiveQuery");
        return query[Symbol.iterator]();
      },
    };
  }
  return query;
}
