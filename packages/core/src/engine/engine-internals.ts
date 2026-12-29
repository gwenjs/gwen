import type { ComponentDef, LiveQuery } from "@gwenjs/schema";
import type { EntityId } from "./engine-api";
import type { GwenPlugin } from "./engine-types";
import { CoreErrorCodes } from "../errors.generated.js";
import { systemDepthOf } from "../context/system-depth.js";

import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "./types/engine.js";

type EngineParts7 = GwenEngineHooksFacet & GwenEngineStatsFacet;

interface EngineInternalOps {
  setDormant(id: EntityId, dormant: boolean): boolean;
  queryIds(components: readonly ComponentDef[]): readonly EntityId[];
  structuralCompares(): number;
  loopDepth(): number;
  flushing(): boolean;
  inFrame(): boolean;
  whenIdle(): Promise<void>;
  publishTransforms(): void;
  holdsPlugin(plugin: GwenPlugin): boolean;
  reportTeardown(plugin: GwenPlugin, error: unknown): void;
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
export function setEntityDormant(engine: EngineParts7, id: EntityId, dormant: boolean): boolean {
  const ops = engineInternals.get(engine);
  if (!ops) return false;
  return ops.setDormant(id, dormant);
}

/**
 * Cached id list for one query. The same array object across a dormancy toggle and a later add.
 * @internal
 */
export function readLiveQueryIds(
  engine: EngineParts7,
  components: readonly ComponentDef[],
): readonly EntityId[] {
  const ops = engineInternals.get(engine);
  if (!ops) return [];
  return ops.queryIds(components);
}

/** Key comparisons made while queueing structural ops. Test seam only. @internal */
export function readStructuralCompares(engine: EngineParts7): number {
  const ops = engineInternals.get(engine);
  if (!ops) return -1;
  return ops.structuralCompares();
}

/** Open chunk-loop depth. Test seam only. @internal */
export function readLoopDepth(engine: EngineParts7): number {
  const ops = engineInternals.get(engine);
  if (!ops) return -1;
  return ops.loopDepth();
}

/** True while a chunk loop is open on this engine: structural ops wait for its end. @internal */
export function isChunkLoopOpen(engine: EngineParts7): boolean {
  return (engineInternals.get(engine)?.loopDepth() ?? 0) > 0;
}

/**
 * True while the outermost chunk loop of this engine applies its queue and runs the callbacks
 * deferred by it. False for a non-engine. @internal
 */
export function isChunkLoopFlushing(engine: EngineParts7): boolean {
  return engineInternals.get(engine)?.flushing() ?? false;
}

/** True while a frame is running. A hot swap waits for it. False for a non-engine. @internal */
export function readInFrame(engine: EngineParts7): boolean {
  return engineInternals.get(engine)?.inFrame() ?? false;
}

/** Resolves when the frame in flight has ended. At once for a non-engine. @internal */
export function whenFrameIdle(engine: EngineParts7): Promise<void> {
  return engineInternals.get(engine)?.whenIdle() ?? Promise.resolve();
}

/**
 * `update_transforms` out of a frame: each node made since the last history commit gets a pose to
 * draw. A throw is reported as the one of the frame. Nothing for a non-engine. @internal
 */
export function publishTransforms(engine: EngineParts7): void {
  engineInternals.get(engine)?.publishTransforms();
}

/**
 * True when `plugin` itself is installed, not another one of its name: its teardown is still to
 * run. False for a non-engine. @internal
 */
export function holdsPlugin(engine: EngineParts7, plugin: GwenPlugin): boolean {
  return engineInternals.get(engine)?.holdsPlugin(plugin) ?? false;
}

/** Tell that the teardown of `plugin` threw, as for an installed one. @internal */
export function reportTeardown(engine: EngineParts7, plugin: GwenPlugin, error: unknown): void {
  engineInternals.get(engine)?.reportTeardown(plugin, error);
}

/**
 * Update phase and the per-entity warning, keyed by the engine object.
 * Not a field or a method on a system or a plugin.
 */
type SystemFramePhase = "engine:before-update" | "engine:update" | "engine:after-update";

type PerEntityApi = "Query.each" | "useComponent" | "createLiveQuery";

const framePhases = new WeakMap<object, SystemFramePhase>();
const suppressDepths = new WeakMap<object, number>();
const warnedApis = new WeakMap<object, Set<PerEntityApi>>();
const queryEngines = new WeakMap<object, EngineParts7>();

/** Remember which engine owns this chunk query. `useActorQuery` reads it back. */
export function rememberQueryEngine(query: object, engine: EngineParts7): void {
  queryEngines.set(query, engine);
}

/** Engine passed to {@link rememberQueryEngine}, if this object is a chunk query. */
export function readQueryEngine(query: object): EngineParts7 | undefined {
  return queryEngines.get(query);
}

/** Set the phase `Query.each` will report. `null` clears it. */
export function setFramePhase(engine: EngineParts7, phase: SystemFramePhase | null): void {
  if (phase === null) {
    framePhases.delete(engine);
    return;
  }
  framePhases.set(engine, phase);
}

/** Hide the per-entity warning while `useActorQuery` calls `Query.each`. */
export function pushPerEntitySuppress(engine: EngineParts7): void {
  suppressDepths.set(engine, (suppressDepths.get(engine) ?? 0) + 1);
}

/** Pair of {@link pushPerEntitySuppress}. Extra calls stop at zero. */
export function popPerEntitySuppress(engine: EngineParts7): void {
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
export function warnPerEntityPath(engine: EngineParts7, api: PerEntityApi): void {
  if (__GWEN_DEV__) {
    const phase = framePhases.get(engine);
    if (phase === undefined) return;
    if (systemDepthOf(engine) === 0) return;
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
export function watchLiveQuery<T>(engine: EngineParts7, query: LiveQuery<T>): LiveQuery<T> {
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
