/**
 * @file What a pool does to a slot it takes again: `init` with the props of this acquire, the rows,
 * the spawn pose of `set.at`, and the undo of a reuse whose callbacks threw.
 */

import { uncheckedAt } from "@gwenjs/kit";

import type { EntityId } from "../../../engine/engine-api";
import { setEntityDormant } from "../../../engine/engine-internals";
import { PREFAB_INIT } from "../define-prefab";
import { initRow, releaseRun, runInit, type InitRun } from "../prefab-init";
import { writeSpawnPose, type PoseEngine } from "../spawn-pose";
import type { ActorDefinition, ActorInstance } from "../types";
import { createRowWriter } from "./row-writer";

/** The two steps of a reuse, built once per pool. */
export function createPoolReuse<Props, PublicAPI>(
  actor: ActorDefinition<Props, PublicAPI>,
  actorName: string,
) {
  const rows = createRowWriter(() => actor._prefab.components);

  /** Runs the `init` of the prefab. `null` for a prefab with no `init`. Nothing is written. */
  function init(props: unknown): InitRun | null {
    return runInit(actor._prefab, props, actorName);
  }

  /**
   * Resets the rows, patches what `init` set, wakes the slot and writes the pose of `set.at`, then
   * releases `run`. False when the entity is gone.
   */
  function write(engine: PoseEngine, id: EntityId, run: InitRun | null): boolean {
    try {
      rows.reset(engine, id);
      if (PREFAB_INIT && run !== null) {
        const slots = actor._prefab.components;
        for (let i = 0; i < slots.length; i += 1) {
          const slot = uncheckedAt(slots, i);
          const row = initRow(run, slot);
          if (row !== undefined) rows.patch(engine, id, slot.def, row);
        }
      }
      if (!setEntityDormant(engine, id, false) && !engine.isAlive(id)) return false;
      writeSpawnPose(engine, id, run, true);
      return true;
    } finally {
      releaseRun(run);
    }
  }

  return { init, write };
}

/**
 * Undo a reuse whose `onReset` or `onEnable` threw: `onDisable`, then `onRelease`, then the scope
 * pauses. No actor:disable and no pool:release, since neither enable nor acquire fired.
 * An undo callback that throws is logged, so the caller still gets the original error.
 */
export function undoReuse<Engine, PublicAPI>(
  engine: Engine,
  id: EntityId,
  inst: ActorInstance<PublicAPI>,
  log: (engine: Engine, id: EntityId, message: string, error: unknown) => void,
): void {
  for (let i = 0; i < inst._disable.length; i += 1) {
    try {
      uncheckedAt(inst._disable, i)();
    } catch (error) {
      log(engine, id, "pool reuse rollback threw", error);
    }
  }
  for (let i = 0; i < inst._release.length; i += 1) {
    try {
      uncheckedAt(inst._release, i)();
    } catch (error) {
      log(engine, id, "pool reuse rollback threw", error);
    }
  }
  inst._scope.forgetIsolation();
  inst._scope.pause();
}
