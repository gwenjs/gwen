import { GwenError, type EntityId } from "@gwenjs/schema";

import { Physics2DErrorCodes } from "../errors";
import type { BodyKind } from "../types/index";
import type { P2State } from "./plugin-context";

/** Rethrows what a physics export threw. A catch block calls it, so no closure is made per call. */
export function failExport(st: P2State, exportName: string, err: unknown): never {
  const surface = st.surface;
  if (surface === null) throw err;
  throw surface.mapError(err, exportName);
}

/** The `PHYSICS2D:BODY_NOT_FOUND` error of `operation` on a live entity with no rigid body. */
export function noBodyError(operation: string): GwenError {
  return new GwenError(
    Physics2DErrorCodes.BODY_NOT_FOUND,
    `${operation} rejected an entity with no rigid body.`,
  );
}

/** The `PHYSICS2D:BODY_NOT_KINEMATIC` error of a kinematic `operation` on a fixed or dynamic body. */
export function notKinematicError(
  operation: string,
  entityId: EntityId,
  kind: BodyKind | undefined,
): GwenError {
  return new GwenError(
    Physics2DErrorCodes.BODY_NOT_KINEMATIC,
    // "unknown" is unreachable: both setOwner callers, addRigidBody and the actor body build, set kindBySlot right after it.
    `${operation} rejected a ${kind ?? "unknown"} body of entity ${entityId}: only a kinematic body can be aimed.`,
  );
}

/** Registry checks stay outside this helper. A trap still poisons the bridge. */
export function callPhysicsExport<T>(st: P2State, exportName: string, run: () => T): T {
  try {
    return run();
  } catch (err) {
    return failExport(st, exportName, err);
  }
}
