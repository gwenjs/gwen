/**
 * @file Where a 3D body starts, shared by the four body composables: its `initialPosition` and
 * `initialRotation`, else the world pose of the actor's 3D node, at spawn and at each pool acquire.
 */
import { onDestroy, onDisable, onEnable, useTransform3D } from "#gwen/actor";
import type { Quat, Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import { bodyIdOf, placeNodeAtBody, useActorBody3D, type Body3D } from "../plugin/actor-body";
import type { Physics3DAPI } from "../types/api";

const ZERO: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: 0 });

/** The start options a body composable was given. */
export interface BodyStart {
  readonly initialPosition?: Partial<Vec3>;
  readonly initialRotation?: Partial<Quat>;
  readonly initialLinearVelocity?: Partial<Vec3>;
  readonly initialAngularVelocity?: Partial<Vec3>;
}

/**
 * Must be called in the actor factory, before the body is declared. With no `initialPosition`, the
 * body starts at the world pose of the actor's 3D node (one is made at the origin when there is
 * none, as the body would make). A pool release stops the body; an acquire puts it at that pose
 * again, after `onReset`, with the start velocities, or at rest.
 *
 * @param physics - The physics service of the engine.
 * @param entityId - Entity of the actor.
 * @param start - The start options of the composable.
 * @returns The start pose, read at each call.
 */
export function useBodyPose(physics: Physics3DAPI, entityId: EntityId, start: BodyStart) {
  const node = start.initialPosition === undefined ? useTransform3D() : undefined;

  function position(): Partial<Vec3> {
    if (start.initialPosition !== undefined || node === undefined)
      return start.initialPosition ?? ZERO;
    const world = node.world; // shared by every handle: copy now
    return { x: world.x, y: world.y, z: world.z };
  }

  function rotation(): Partial<Quat> | undefined {
    if (start.initialRotation !== undefined || node === undefined) return start.initialRotation;
    const world = node.world;
    return { x: world.qx, y: world.qy, z: world.qz, w: world.qw };
  }

  onDisable(() => {
    if (!physics.hasBody(entityId)) return;
    physics.setBodyState(entityId, { linearVelocity: ZERO, angularVelocity: ZERO });
  });
  onEnable(() => {
    if (!physics.hasBody(entityId)) return;
    physics.setBodyState(entityId, {
      position: position(),
      rotation: rotation() ?? { x: 0, y: 0, z: 0, w: 1 },
      ...(start.initialLinearVelocity !== undefined
        ? { linearVelocity: start.initialLinearVelocity }
        : {}),
      ...(start.initialAngularVelocity !== undefined
        ? { angularVelocity: start.initialAngularVelocity }
        : {}),
    });
    placeNodeAtBody(physics, entityId);
  });

  return () => ({ position: position(), rotation: rotation() });
}

/** Declares the body of the actor on its record. `ready` builds it: false with none to act on. */
export function useDeclaredBody(
  physics: Physics3DAPI,
  entityId: EntityId,
  composable: string,
  body: Omit<Body3D, "pose"> & BodyStart,
) {
  const record = useActorBody3D(physics, composable);
  record.declare({ ...body, pose: useBodyPose(physics, entityId, body) }, composable);

  let handle = 0; // The last one: a disabled body has none.
  const readHandle = () => (handle = bodyIdOf(physics, entityId) ?? handle);
  let gone = false;
  onDestroy(() => void (gone = true));
  const ready = () => {
    // A destroyed actor reaches the service too, which refuses it.
    if (!record.active) return gone;
    record.build();
    return true;
  };

  return {
    record,
    ready,
    bodyId(): number {
      ready();
      return readHandle();
    },
    disable(): void {
      readHandle();
      record.disable();
    },
  };
}
