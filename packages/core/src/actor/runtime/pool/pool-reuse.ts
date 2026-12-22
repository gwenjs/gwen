/**
 * @file What a pool does to a slot it takes again: `init` with the props of this acquire, the rows,
 * the pose of `set.at` under the place of this acquire or of `set.at3d`, and the undo of a reuse
 * whose callbacks threw.
 */

import { GwenError, type SpawnPlace } from "@gwenjs/schema";
import { uncheckedAt } from "@gwenjs/kit";

import type { EntityId } from "../../../engine/engine-api";
import { setEntityDormant } from "../../../engine/engine-internals";
import { entityIndex } from "../../../types/entity";
import { SpawnErrorCodes } from "../../../errors.generated";
import { PREFAB_INIT } from "../define-prefab";
import { initRow, releaseRun, runInit, type InitRun } from "../prefab-init";
import { writeSpawnPose, type PoseEngine } from "../spawn-pose";
import { movePose3D } from "../spawn-pose-3d";
import type { ActorDefinition, ActorInstance } from "../types";
import { freshenReuseNode } from "./reuse-node";
import { createRowWriter } from "./row-writer";

/** The two steps of a reuse, built once per pool. */
export function createPoolReuse<Props, PublicAPI>(
  actor: ActorDefinition<Props, PublicAPI>,
  actorName: string,
) {
  const rows = createRowWriter(() => actor._prefab.components);

  /** Throws when `init` wrote a component the slot lost: its row would be dropped. */
  function refuseLostRows(engine: PoseEngine, id: EntityId, run: InitRun): void {
    const slots = actor._prefab.components;
    for (let i = 0; i < slots.length; i += 1) {
      const slot = uncheckedAt(slots, i);
      if (initRow(run, slot) === undefined || rows.holds(engine, id, slot.def)) continue;
      // A dead entity holds no row: `write` reports it and the pool takes another slot.
      if (!engine.isAlive(id)) return;
      throw new GwenError(
        SpawnErrorCodes.PREFAB_SET_UNKNOWN_COMPONENT,
        `init of "${actorName}" wrote "${slot.def.name}", which this pooled slot no longer has (a previous life removed it).`,
        {
          composable: "pool.acquire",
          hint: __GWEN_DEV__
            ? "Do not remove prefab components from a pooled actor, or write this component in onReset after adding it back."
            : undefined,
        },
      );
    }
  }

  /**
   * Runs the `init` of the prefab for the slot `id`. `null` for a prefab with no `init`. Nothing
   * is written.
   *
   * @throws {GwenError} `CORE:PREFAB_SET_UNKNOWN_COMPONENT` when `init` wrote a component the slot
   *   no longer has. The run is released.
   */
  function init(engine: PoseEngine, id: EntityId, props: unknown): InitRun | null {
    const run = runInit(actor._prefab, props, actorName, engine);
    if (!PREFAB_INIT || run === null) return run;
    let accepted = false;
    try {
      refuseLostRows(engine, id, run);
      accepted = true;
    } finally {
      if (!accepted) releaseRun(run);
    }
    return run;
  }

  /**
   * Resets the rows, patches what `init` set, wakes the slot and writes the pose of `set.at` under
   * `place`, or of `set.at3d`, then releases `run`. False when the entity is gone.
   */
  function write(
    engine: PoseEngine,
    id: EntityId,
    run: InitRun | null,
    place: SpawnPlace | undefined,
  ): boolean {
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
      const idx = entityIndex(id);
      let scale = place?.scale;
      if (PREFAB_INIT && run !== null && run.pose === 3) {
        movePose3D(engine, idx, run);
        scale = undefined;
      } else writeSpawnPose(engine, id, run, true, place);
      // `onReset` reads the new pose, and the scale of the place or 1.
      freshenReuseNode(engine.tryInject("wasm:bridge"), idx, scale);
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
