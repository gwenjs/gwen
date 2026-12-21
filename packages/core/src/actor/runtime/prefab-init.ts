/**
 * @file Runs the `init(props, set)` of a prefab and writes what it set into the rows of a new
 * entity. One run object per nesting depth, reused by every spawn: a spawn path reads the run
 * before the next `init` at the same depth (the rows are written before the factory).
 * Every entry point returns at once when the build flag `PREFAB_INIT` is off.
 */

import { GwenError, type GwenPluginEngine } from "@gwenjs/schema";
import { uncheckedAt } from "@gwenjs/kit";

import type { EntityId } from "../../engine/engine-api";
import { SpawnErrorCodes } from "../../errors.generated";
import type { ComponentDef } from "../../system/runtime/define-system";
import { PREFAB_INIT, type AnyPrefab } from "./define-prefab";
import type { RuntimeSetter } from "./prefab-types";

/** What one `init` call wrote. Valid until the next `init` at the same depth. */
interface InitRun {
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
  const set: RuntimeSetter = (def, patch) => {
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
  const run: InitRun = { n: 0, defs: [], patches: [], prefab: null, owner: "", open: false, set };
  return run;
}

/**
 * Run the `init` of `prefab` with `props`. Returns `null` for a prefab with no `init`.
 * Nothing exists yet: a throw creates nothing.
 *
 * @throws {GwenError} `CORE:PREFAB_SET_UNKNOWN_COMPONENT` when `set` gets a component the prefab
 *   does not hold; `CORE:PREFAB_INIT_ASYNC` when `init` returns a promise (dev) or `set` is called
 *   after `init` returned. The error of `init` itself goes on unchanged.
 */
function runInit(prefab: AnyPrefab, props: unknown, owner: string): InitRun | null {
  if (!PREFAB_INIT || prefab.init === undefined) return null;
  const run = runs[depth] ?? (runs[depth] = makeRun());
  run.n = 0;
  run.prefab = prefab;
  run.owner = owner;
  run.open = true;
  depth += 1;
  try {
    const out: unknown = prefab.init(props, run.set);
    if (__GWEN_DEV__ && typeof out === "object" && out !== null && "then" in out) {
      throw prefabError(
        SpawnErrorCodes.PREFAB_INIT_ASYNC,
        run,
        "returned a promise. init runs before the entity exists and must be synchronous.",
        "Move the asynchronous work to onStart.",
      );
    }
  } finally {
    run.open = false;
    depth -= 1;
  }
  return run;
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
 * Create the entity of one spawn: `init` first, then one row per slot of the prefab.
 * A failure after the entity exists destroys it.
 */
export function spawnPrefabEntity(
  engine: GwenPluginEngine,
  prefab: AnyPrefab,
  props: unknown,
  owner: string,
): EntityId {
  const run = runInit(prefab, props, owner);
  const entityId = engine.createEntity();
  try {
    for (let i = 0; i < prefab.components.length; i++) {
      const entry = uncheckedAt(prefab.components, i);
      engine.addComponent(entityId, entry.def, rowFor(run, entry.def, entry.defaults));
    }
  } catch (error) {
    engine.destroyEntity(entityId);
    throw error;
  }
  return entityId;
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
  for (let i = 0; i < prefab.components.length; i++) {
    const entry = uncheckedAt(prefab.components, i);
    if (engine.hasComponent(entityId, entry.def)) continue;
    // `init` runs once, and only when a component was gained.
    if (run === undefined) run = runInit(prefab, props, owner);
    engine.addComponent(entityId, entry.def, rowFor(run, entry.def, entry.defaults));
  }
}
