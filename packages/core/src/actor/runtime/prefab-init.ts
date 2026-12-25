/**
 * @file Runs the `init(props, set)` of a prefab and writes what it set into a new entity: its
 * rows, then the spawn pose. In dev, each `init` gets a new run object: a kept `set` finds its
 * run closed for ever. In production, two run objects per nesting depth are leased in turn: a
 * `set` kept from the lease before finds its run closed, an older one may find it open again.
 * A run keeps its depth until the rows are written: a spawn that starts meanwhile (an
 * `entity:spawn` hook) runs at the next depth.
 * Every entry point returns at once when the build flag `PREFAB_INIT` is off.
 */

import {
  GwenError,
  type InferComponent,
  type RuntimeSetter,
  type SpawnPlace,
} from "@gwenjs/schema";
import { uncheckedAt } from "@gwenjs/kit";

import type { EntityId } from "../../engine/engine-api";
import { rowlessEntities } from "../../engine/engine-entities";
import { isChunkLoopOpen } from "../../engine/engine-internals";
import { SpawnErrorCodes } from "../../errors.generated";
import type { ComponentDef } from "../../system/runtime/define-system";
import { ANONYMOUS, PREFAB_INIT, type AnyPrefab } from "./define-prefab";
import { warnFlatZ } from "./flat-z-warning";
import {
  detachRow,
  listedBefore,
  openRow,
  writeRow,
  writtenRow,
  type RunRows,
} from "./prefab-rows";
import { writeSpawnPose, type PoseEngine, type SpawnPose } from "./spawn-pose";
import { pose3DWriter } from "./spawn-pose-3d";
import { placesBare3D, writeBare3D } from "./bare-pose-3d";

/** What one `init` call wrote. Valid until `releaseRun`. @internal */
export interface InitRun extends SpawnPose {
  /** The number of this lease at its depth: a row of another number is stale. */
  lease: number;
  /** True from `runInit` to `releaseRun`. */
  held: boolean;
  readonly rows: RunRows;
  prefab: AnyPrefab | null;
  /** The actor that spawns, for messages. `null`: `usePrefab` and `placePrefab` have none. */
  actor: string | null;
  open: boolean;
  readonly set: RuntimeSetter;
}

/** Production only: the two runs of depth `d` are at `2d` and `2d + 1`. */
const runs: InitRun[] = [];
const leases: number[] = [];
let depth = 0;

/**
 * The start of an `init` message: the prefab when it has a name, and the actor that spawns it.
 * Build it only to throw. @internal
 */
export function initOf(prefab: AnyPrefab | null, actor: string | null): string {
  const name = prefab?.__prefabName__ || ANONYMOUS;
  if (name === ANONYMOUS) return `init of "${actor ?? ANONYMOUS}"`;
  return `init of prefab "${name}"${actor === null ? "" : ` (actor "${actor}")`}`;
}

function prefabError(code: string, run: InitRun, what: string, hint: string): GwenError {
  return new GwenError(code, `${initOf(run.prefab, run.actor)} ${what}`, {
    composable: "definePrefab",
    hint: __GWEN_DEV__ ? hint : undefined,
  });
}

function lateWrite(run: InitRun): GwenError {
  return prefabError(
    SpawnErrorCodes.PREFAB_INIT_ASYNC,
    run,
    "wrote a component after it returned. init runs before the entity exists and must be synchronous.",
    "Move the asynchronous work to onStart, and write the result through useComponent.",
  );
}

function unknownComponent(run: InitRun, name: string): GwenError {
  const held = run.prefab?.components.map((slot) => slot.def.name).join(", ") ?? "";
  return prefabError(
    SpawnErrorCodes.PREFAB_SET_UNKNOWN_COMPONENT,
    run,
    `wrote "${name}", which the prefab does not hold (it holds: ${held}).`,
    `Add ${name} to the prefab list, or write it in the actor factory.`,
  );
}

function flatEngine(run: InitRun): GwenError {
  return prefabError(
    SpawnErrorCodes.SPAWN_POSE_3D_UNAVAILABLE,
    run,
    "called set.at3d(x, y, z), and this engine has no 3D transform (variant physics2d).",
    "Use set.at(x, y, rotation) on a 2D engine.",
  );
}

/**
 * What `set.row` receives: a component, or a string from untyped code. Conditional, so that
 * TypeScript matches it with the parameter of `PrefabSetter.row`.
 */
type RowArg<C> = [C] extends [ComponentDef] ? C : string;

/** True when `row` holds every field of `def`, so it reads as a row of `def`. */
function isRowOf<C extends ComponentDef>(def: RowArg<C>, row: object): row is InferComponent<C> {
  if (typeof def === "string") return false;
  for (const key in def.schema) if (!(key in row)) return false;
  return true;
}

function makeRun(): InitRun {
  // The type of `set` turns a component the prefab does not hold into a message string: a string
  // here is that case, reached by untyped code.
  const slotOf = (def: ComponentDef | string): AnyPrefab["components"][number] => {
    if (!run.open) throw lateWrite(run);
    if (typeof def === "string") throw unknownComponent(run, def);
    const slots = run.prefab?.components ?? [];
    for (let i = 0; i < slots.length; i += 1) {
      const slot = uncheckedAt(slots, i);
      if (slot.def.name === def.name) return slot;
    }
    throw unknownComponent(run, def.name);
  };
  const write = (def: ComponentDef | string, patch: object): void =>
    writeRow(run.rows, slotOf(def), run.lease, patch);
  const row = <C extends ComponentDef>(def: RowArg<C>): InferComponent<C> => {
    const held = openRow(run.rows, slotOf(def), run.lease).row;
    if (isRowOf<C>(def, held)) return held;
    // A namesake of a slot, with a field the slot does not have.
    throw unknownComponent(run, typeof def === "string" ? def : def.name);
  };
  const at = (x: number, y: number, rotation = 0): void => {
    if (!run.open) throw lateWrite(run);
    run.pose = 2;
    run.x = x;
    run.y = y;
    run.rotation = rotation;
  };
  const at3d: RuntimeSetter["at3d"] = (x, y, z, rotation) => {
    if (!run.open) throw lateWrite(run);
    if (run.write3d === null) throw flatEngine(run);
    run.pose = 3;
    run.x = x;
    run.y = y;
    run.z = z;
    run.qx = rotation?.x ?? 0;
    run.qy = rotation?.y ?? 0;
    run.qz = rotation?.z ?? 0;
    run.qw = rotation?.w ?? 1;
  };
  const set: RuntimeSetter = Object.assign(write, { at, at3d, row });
  const run: InitRun = {
    lease: 0,
    held: false,
    rows: new WeakMap(),
    pose: 0,
    x: 0,
    y: 0,
    z: 0,
    rotation: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 1,
    write3d: null,
    prefab: null,
    actor: null,
    open: false,
    set,
  };
  return run;
}

/**
 * Run the `init` of `prefab` with `props`. Returns `null` for a prefab with no `init`.
 * Nothing exists yet: a throw creates nothing. A returned run holds its depth: the caller calls
 * `releaseRun` once the rows are written. `set.at3d` throws unless `engine` is given and has a 3D
 * transform: a physics2d engine has none.
 *
 * @throws {GwenError} `CORE:PREFAB_SET_UNKNOWN_COMPONENT` when `set` gets a component the prefab
 *   does not hold; `CORE:PREFAB_INIT_ASYNC` when `init` returns a promise or `set` is called
 *   after `init` returned; `CORE:SPAWN_POSE_3D_UNAVAILABLE` when `set.at3d` runs with no 3D
 *   writer. The error of `init` itself goes on unchanged.
 * @internal
 */
export function runInit(
  prefab: AnyPrefab,
  props: unknown,
  actor: string | null,
  engine?: PoseEngine,
): InitRun | null {
  if (!PREFAB_INIT || prefab.init === undefined) return null;
  const lease = (leases[depth] ?? 0) + 1;
  leases[depth] = lease;
  const at = 2 * depth + (lease % 2);
  const run = __GWEN_DEV__ ? makeRun() : (runs[at] ?? (runs[at] = makeRun()));
  run.lease = lease;
  run.held = true;
  run.pose = 0;
  run.write3d = engine === undefined ? null : pose3DWriter(engine);
  run.prefab = prefab;
  run.actor = actor;
  run.open = true;
  depth += 1;
  let returned = false;
  try {
    const out: unknown = prefab.init(props, run.set);
    if (typeof out === "object" && out !== null && "then" in out) {
      throw prefabError(
        SpawnErrorCodes.PREFAB_INIT_ASYNC,
        run,
        "returned a promise. init runs before the entity exists and must be synchronous.",
        "Move the asynchronous work to onStart.",
      );
    }
    returned = true;
  } finally {
    run.open = false;
    if (!returned) releaseRun(run);
  }
  return run;
}

/** Free the depth a run from `runInit` holds. A second call does nothing. @internal */
export function releaseRun(run: InitRun | null | undefined): void {
  if (!run?.held) return;
  run.held = false;
  depth -= 1;
}

/** The row `init` wrote for `slot`, or `undefined`. Valid until `releaseRun`. @internal */
export function initRow(run: InitRun, slot: AnyPrefab["components"][number]): object | undefined {
  return writtenRow(run.rows, slot, run.lease);
}

/**
 * The row of one slot for an add: what `init` wrote, else the slot defaults. A queued add keeps
 * what it is given, so it gets a copy.
 */
function rowFor(
  engine: PoseEngine,
  run: InitRun | null,
  slot: AnyPrefab["components"][number],
): object {
  const row = run === null ? undefined : initRow(run, slot);
  if (row === undefined) return slot.defaults;
  return isChunkLoopOpen(engine) ? detachRow(row) : row;
}

/**
 * Create the entity of one spawn: `init` first, then one row per slot of the prefab, then the
 * spawn pose (see `writeSpawnPose`, and `bare-pose-3d.ts` for an actor with no prefab).
 * A failure after the entity exists destroys it.
 */
export function spawnPrefabEntity(
  engine: PoseEngine,
  prefab: AnyPrefab,
  props: unknown,
  actor: string | null,
  place?: SpawnPlace,
): EntityId {
  const run = runInit(prefab, props, actor, engine);
  try {
    // `createEntity` fires `entity:spawn`: a hook that spawns runs at the next depth.
    const entityId = engine.createEntity();
    try {
      // Asked after `createEntity`: its hook may have added a component of the prefab.
      const rowless = rowlessEntities(engine, entityId);
      for (let i = 0; i < prefab.components.length; i++) {
        const entry = uncheckedAt(prefab.components, i);
        const row = rowFor(engine, run, entry);
        if (rowless && !listedBefore(prefab.components, i)) {
          rowless.addComponent(entityId, entry.def, row, true);
        } else engine.addComponent(entityId, entry.def, row);
      }
      if (
        (typeof __GWEN_ACTOR_PLACE_3D__ === "undefined" || __GWEN_ACTOR_PLACE_3D__) &&
        (typeof __GWEN_ACTOR_WITHOUT_PREFAB__ === "undefined" || __GWEN_ACTOR_WITHOUT_PREFAB__) &&
        placesBare3D(engine, prefab, place)
      ) {
        writeBare3D(engine, entityId, place);
      } else {
        writeSpawnPose(engine, entityId, run, false, place);
        // `set.at3d` takes the `z` of the place: only a 2D node drops it.
        if (__GWEN_DEV__) {
          if (run?.pose !== 3) {
            warnFlatZ(engine, actor ?? (prefab.__prefabName__ || ANONYMOUS), place);
          }
        }
      }
    } catch (error) {
      engine.destroyEntity(entityId);
      throw error;
    }
    return entityId;
  } finally {
    releaseRun(run);
  }
}

/**
 * Hot swap: add each component the prefab gained to a live entity, with the row `init` writes
 * for the stored props. A component the entity already holds keeps its live value.
 */
export function addGainedComponents(
  engine: PoseEngine,
  entityId: EntityId,
  prefab: AnyPrefab,
  props: unknown,
  actor: string,
): void {
  let run: InitRun | null | undefined;
  try {
    for (let i = 0; i < prefab.components.length; i++) {
      const entry = uncheckedAt(prefab.components, i);
      if (engine.hasComponent(entityId, entry.def)) continue;
      // `init` runs once, and only when a component was gained.
      if (run === undefined) run = runInit(prefab, props, actor, engine);
      engine.addComponent(entityId, entry.def, rowFor(engine, run, entry));
    }
  } finally {
    releaseRun(run);
  }
}
