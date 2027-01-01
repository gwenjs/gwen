/**
 * @file What a pool does to a slot it takes again: `init` with the props of this acquire, the rows,
 * the pose of `set.at` or `set.at3d` under the place of this acquire, or the origin with no pose,
 * and the undo of a reuse whose callbacks threw.
 */

import { GwenError, type SpawnPlace } from "@gwenjs/schema";
import { uncheckedAt } from "@gwenjs/kit";

import type { EntityId } from "../../../engine/engine-api";
import { snapTransformHistory } from "../../../bridge/history-snap";
import { setEntityDormant } from "../../../engine/engine-internals";
import { entityIndex } from "../../../types/entity";
import { SpawnErrorCodes } from "../../../errors.generated";
import { PREFAB_INIT } from "../define-prefab";
import { hasEnded } from "../end-actor";
import { warnFlatZ } from "../flat-z-warning";
import { initOf, initRow, releaseRun, runInit, type InitRun } from "../prefab-init";
import { writeSpawnPose, type PoseEngine } from "../spawn-pose";
import { movePose3D, resetPose3D } from "../spawn-pose-3d";
import { placesBare3D, reuseBare3D } from "../bare-pose-3d";
import type { ActorDefinition, ActorInstance } from "../types";
import { freshenReuseNode } from "./reuse-node";
import { createReuseParents } from "./reuse-parent";
import { createRowWriter } from "./row-writer";

/** The two steps of a reuse, built once per pool. */
export function createPoolReuse<Props, PublicAPI>(
  actor: ActorDefinition<Props, PublicAPI>,
  actorName: string,
) {
  const rows = createRowWriter(() => actor._prefab.components);
  const parents = createReuseParents();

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
        `${initOf(actor._prefab, actorName)} wrote "${slot.def.name}", which this pooled slot no longer has (a previous life removed it).`,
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
   *   no longer has, `CORE:INVALID_PARENT` when the parent of `place` cannot take the slot. The run
   *   is released.
   */
  function init(
    engine: PoseEngine,
    id: EntityId,
    props: unknown,
    place: SpawnPlace | undefined,
  ): InitRun | null {
    const run = runInit(actor._prefab, props, actorName, engine);
    let accepted = false;
    try {
      if (PREFAB_INIT && run !== null) refuseLostRows(engine, id, run);
      if (place?.parent) {
        parents.refuse(
          engine,
          id,
          place.parent.entityId,
          ((typeof __GWEN_ACTOR_PLACE_3D__ === "undefined" || __GWEN_ACTOR_PLACE_3D__) &&
            (typeof __GWEN_ACTOR_WITHOUT_PREFAB__ === "undefined" ||
              __GWEN_ACTOR_WITHOUT_PREFAB__) &&
            placesBare3D(engine, actor._prefab, place)) ||
            run?.pose === 3,
        );
      }
      accepted = true;
    } finally {
      if (!accepted) releaseRun(run);
    }
    return run;
  }

  /**
   * Writes the rows, what `init` set included, wakes the slot and writes the pose of `set.at` or
   * `set.at3d` under `place` and its parent, then releases `run`. A node that takes no pose goes to
   * the origin, unrotated. False when the entity is gone.
   */
  function write(
    engine: PoseEngine,
    id: EntityId,
    run: InitRun | null,
    place: SpawnPlace | undefined,
  ): boolean {
    try {
      rows.reset(engine, id, run);
      if (!setEntityDormant(engine, id, false) && !engine.isAlive(id)) return false;
      const idx = entityIndex(id);
      let scale = place?.scale;
      let deep = false;
      let unwritten = false;
      if (PREFAB_INIT && run !== null && run.pose === 3) {
        movePose3D(engine, idx, run, place);
        scale = undefined;
        deep = true;
      } else if (
        (typeof __GWEN_ACTOR_PLACE_3D__ === "undefined" || __GWEN_ACTOR_PLACE_3D__) &&
        (typeof __GWEN_ACTOR_WITHOUT_PREFAB__ === "undefined" || __GWEN_ACTOR_WITHOUT_PREFAB__) &&
        reuseBare3D(engine, id, actor._prefab, place)
      ) {
        // The 2D node of an earlier life goes to 0,0.
        writeSpawnPose(engine, id, null, true);
        scale = undefined;
        deep = true;
      } else {
        writeSpawnPose(engine, id, run, true, place);
        if (__GWEN_DEV__) warnFlatZ(engine, actorName, place);
        unwritten = true;
      }
      parents.write(engine, id, place?.parent?.entityId, deep);
      // `onReset` reads the new pose, and the scale of the place or 1.
      const owner = engine.tryInject("wasm:bridge");
      // A 3D node nothing wrote still holds the last life. With no node, no other call.
      if (freshenReuseNode(owner, idx, scale) && unwritten) {
        resetPose3D(engine, idx);
        snapTransformHistory(owner, idx);
      }
      return true;
    } finally {
      releaseRun(run);
    }
  }

  return { init, write, spawned: parents.spawned, cancel: parents.cancel };
}

/** The slot goes to sleep: marked first, so a listener of the pause reads it, then paused. */
export function sleepSlot<PublicAPI>(inst: ActorInstance<PublicAPI>): void {
  inst._scope.forgetIsolation();
  inst._asleep = true;
  inst._scope.pause();
}

/** `acquire()` takes the slot again: no mark, no pause. */
export function wakeSlot<PublicAPI>(inst: ActorInstance<PublicAPI>): void {
  inst._asleep = false;
  inst._scope.resume();
}

/**
 * Undo a reuse whose `onReset` or `onEnable` threw: `onDisable`, then `onRelease`, then the slot
 * goes back to sleep. No actor:disable and no pool:release, since neither enable nor acquire fired.
 * An undo callback that throws is logged, so the caller still gets the original error. An actor that
 * has ended runs none, and one that ends here runs no next one.
 */
export function undoReuse<Engine, PublicAPI>(
  engine: Engine,
  id: EntityId,
  inst: ActorInstance<PublicAPI>,
  log: (engine: Engine, id: EntityId, message: string, error: unknown) => void,
): void {
  for (let i = 0; i < inst._disable.length && !hasEnded(inst); i += 1) {
    try {
      uncheckedAt(inst._disable, i)();
    } catch (error) {
      log(engine, id, "pool reuse rollback threw", error);
    }
  }
  for (let i = 0; i < inst._release.length && !hasEnded(inst); i += 1) {
    try {
      uncheckedAt(inst._release, i)();
    } catch (error) {
      log(engine, id, "pool reuse rollback threw", error);
    }
  }
  sleepSlot(inst);
}
