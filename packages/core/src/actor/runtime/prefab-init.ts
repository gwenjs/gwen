/**
 * @file Runs the `init(props, set)` of a prefab and writes what it set into a new entity: its
 * rows, then the spawn pose of `set.at`. One run object per nesting depth, reused by every spawn. A run keeps its depth until
 * the rows are written: a spawn that starts while the rows are written (an `entity:spawn` hook)
 * runs at the next depth and cannot overwrite them.
 * Every entry point returns at once when the build flag `PREFAB_INIT` is off.
 */

import { GwenError, type GwenPluginEngine } from "@gwenjs/schema";
import { uncheckedAt } from "@gwenjs/kit";

import type { EntityId } from "../../engine/engine-api";
import { SpawnErrorCodes } from "../../errors.generated";
import type { ComponentDef } from "../../system/runtime/define-system";
import { PREFAB_INIT, type AnyPrefab } from "./define-prefab";
import type { RuntimeSetter } from "./prefab-types";
import { writeSpawnPose, type PoseEngine, type SpawnPose } from "./spawn-pose";

/** What one `init` call wrote. Valid until `releaseRun`. @internal */
export interface InitRun extends SpawnPose {
  /** Number of `set` patches, in call order. */
  n: number;
  readonly defs: ComponentDef[];
  readonly patches: object[];
  prefab: AnyPrefab | null;
  /** Who spawns, for messages: the actor name. */
  owner: string;
  open: boolean;
  readonly set: RuntimeSetter;
}

const runs: InitRun[] = [];
let depth = 0;

function prefabError(code: string, run: InitRun, what: string, hint: string): GwenError {
  return new GwenError(code, `init of "${run.owner}" ${what}`, {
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

function makeRun(): InitRun {
  // The type of `set` turns a component the prefab does not hold into a message string: a string
  // here is that case, reached by untyped code.
  const write = (def: ComponentDef | string, patch: object): void => {
    if (!run.open) throw lateWrite(run);
    if (typeof def === "string") throw unknownComponent(run, def);
    const slots = run.prefab?.components ?? [];
    let held = false;
    for (let i = 0; i < slots.length; i += 1) {
      if (slots[i]?.def.name === def.name) {
        held = true;
        break;
      }
    }
    if (!held) throw unknownComponent(run, def.name);
    run.defs[run.n] = def;
    run.patches[run.n] = patch;
    run.n += 1;
  };
  const at = (x: number, y: number, rotation = 0): void => {
    if (!run.open) throw lateWrite(run);
    run.pose = true;
    run.x = x;
    run.y = y;
    run.rotation = rotation;
  };
  const set: RuntimeSetter = Object.assign(write, { at });
  const run: InitRun = {
    n: 0,
    defs: [],
    patches: [],
    pose: false,
    x: 0,
    y: 0,
    rotation: 0,
    prefab: null,
    owner: "",
    open: false,
    set,
  };
  return run;
}

/**
 * Run the `init` of `prefab` with `props`. Returns `null` for a prefab with no `init`.
 * Nothing exists yet: a throw creates nothing. A returned run holds its depth: the caller calls
 * `releaseRun` once the rows are written.
 *
 * @throws {GwenError} `CORE:PREFAB_SET_UNKNOWN_COMPONENT` when `set` gets a component the prefab
 *   does not hold; `CORE:PREFAB_INIT_ASYNC` when `init` returns a promise (dev) or `set` is called
 *   after `init` returned. The error of `init` itself goes on unchanged.
 * @internal
 */
export function runInit(prefab: AnyPrefab, props: unknown, owner: string): InitRun | null {
  if (!PREFAB_INIT || prefab.init === undefined) return null;
  const run = runs[depth] ?? (runs[depth] = makeRun());
  run.n = 0;
  run.pose = false;
  run.prefab = prefab;
  run.owner = owner;
  run.open = true;
  depth += 1;
  let returned = false;
  try {
    const out: unknown = prefab.init(props, run.set);
    if (__GWEN_DEV__) {
      if (typeof out === "object" && out !== null && "then" in out) {
        throw prefabError(
          SpawnErrorCodes.PREFAB_INIT_ASYNC,
          run,
          "returned a promise. init runs before the entity exists and must be synchronous.",
          "Move the asynchronous work to onStart.",
        );
      }
    }
    returned = true;
  } finally {
    run.open = false;
    if (!returned) depth -= 1;
  }
  return run;
}

/** Free the depth a run from `runInit` holds. @internal */
export function releaseRun(run: InitRun | null | undefined): void {
  if (run) depth -= 1;
}

/**
 * The row of one slot for a fresh entity: the slot defaults, then each `set` patch of that
 * component in call order. The slot defaults object itself when `init` wrote nothing for it.
 */
function rowFor<T extends object>(run: InitRun | null, def: ComponentDef, defaults: T): T {
  if (run === null) return defaults;
  let row: T | null = null;
  for (let i = 0; i < run.n; i += 1) {
    if (run.defs[i]?.name !== def.name) continue;
    row ??= { ...defaults };
    Object.assign(row, run.patches[i]);
  }
  return row ?? defaults;
}

/**
 * Create the entity of one spawn: `init` first, then one row per slot of the prefab, then the
 * pose of `set.at`.
 * `overrides` is merged last into every row, so it wins over the defaults and over `init`.
 * A failure after the entity exists destroys it.
 */
export function spawnPrefabEntity(
  engine: PoseEngine,
  prefab: AnyPrefab,
  props: unknown,
  owner: string,
  overrides?: object,
): EntityId {
  const run = runInit(prefab, props, owner);
  try {
    // `createEntity` fires `entity:spawn`: a hook that spawns runs at the next depth.
    const entityId = engine.createEntity();
    try {
      for (let i = 0; i < prefab.components.length; i++) {
        const entry = uncheckedAt(prefab.components, i);
        const row = rowFor(run, entry.def, entry.defaults);
        engine.addComponent(
          entityId,
          entry.def,
          overrides === undefined ? row : { ...row, ...overrides },
        );
      }
      writeSpawnPose(engine, entityId, run, false);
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
  engine: GwenPluginEngine,
  entityId: EntityId,
  prefab: AnyPrefab,
  props: unknown,
  owner: string,
): void {
  let run: InitRun | null | undefined;
  try {
    for (let i = 0; i < prefab.components.length; i++) {
      const entry = uncheckedAt(prefab.components, i);
      if (engine.hasComponent(entityId, entry.def)) continue;
      // `init` runs once, and only when a component was gained.
      if (run === undefined) run = runInit(prefab, props, owner);
      engine.addComponent(entityId, entry.def, rowFor(run, entry.def, entry.defaults));
    }
  } finally {
    releaseRun(run);
  }
}
