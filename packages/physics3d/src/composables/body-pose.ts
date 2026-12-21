/**
 * @file Where a 3D body starts, shared by the three body composables: its `initialPosition` and
 * `initialRotation`, else the world pose of the actor's 3D node, at spawn and at each pool acquire.
 */
import { onDisable, onEnable, useTransform3D } from "#gwen/actor";
import type { Quat, Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type { Physics3DAPI } from "../types/api";
import type { Physics3DBodyOptions } from "../types/bodies";

const ZERO: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: 0 });

/** The start options a body composable was given. */
export interface BodyStart {
  readonly initialPosition?: Partial<Vec3>;
  readonly initialRotation?: Partial<Quat>;
  readonly initialLinearVelocity?: Partial<Vec3>;
  readonly initialAngularVelocity?: Partial<Vec3>;
}

/**
 * Must be called in the actor factory, before the body is created. With no `initialPosition`, the
 * body starts at the world pose of the actor's 3D node (one is made at the origin when there is
 * none, as the body would make). A pool release stops the body; an acquire puts it at that pose
 * again, after `onReset`, with the start velocities, or at rest.
 *
 * @param physics - The physics service of the engine.
 * @param entityId - Entity of the actor.
 * @param start - The start options of the composable.
 * @param active - Whether the body exists now.
 * @returns The creation options with the start pose filled in, read at each call.
 */
export function useBodyPose(
  physics: Physics3DAPI,
  entityId: EntityId,
  start: BodyStart,
  active: () => boolean,
): (options: Physics3DBodyOptions) => Physics3DBodyOptions {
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
    if (active()) physics.setBodyState(entityId, { linearVelocity: ZERO, angularVelocity: ZERO });
  });
  onEnable(() => {
    if (!active()) return;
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
  });

  return (options) => {
    const turn = rotation();
    return {
      ...options,
      initialPosition: position(),
      ...(turn !== undefined ? { initialRotation: turn } : {}),
    };
  };
}
