// A door seen from above: a post, and a board on a hinge. Nothing falls in this view:
// `physics2d({ gravity: { x: 0, y: 0 } })` in `gwen.config.ts`.
import type { EntityId } from "@gwenjs/core";
import { defineActor, definePrefab, useActor, useEntityId } from "@gwenjs/core/actor";
import {
  defineCollisions,
  useBoxCollider,
  useDynamicBody,
  useJoint,
  useStaticBody,
} from "@gwenjs/physics2d";

// The post and the door overlap at the hinge. No link between their groups: no contact.
const Groups = defineCollisions({ hero: ["post", "door"], post: [], door: [] });

export const PostActor = defineActor(definePrefab([]), () => {
  useStaticBody();
  useBoxCollider({ w: 10, h: 10, group: Groups.post });
});

export const DoorActor = defineActor(definePrefab([]), (props: { post: EntityId }) => {
  useDynamicBody();
  useBoxCollider({ w: 100, h: 10, group: Groups.door });
  const hinge = useJoint({
    type: "revolute",
    bodyA: props.post,
    bodyB: useEntityId(),
    anchorB: { x: -50 }, // The left end of the door, on the centre of the post.
    limits: [0, Math.PI / 2], // Shut at 0, open at a quarter turn, in radians.
  });
  return {
    // A motor: 2 radians per second, with a `maxForce` of 100000.
    open: () => hinge.setMotorVelocity(2, 100_000),
    close: () => hinge.setMotorVelocity(-2, 100_000),
  };
});

/** Call it from `onEnter`. Returns the door. */
export function spawnDoor(x: number, y: number): EntityId {
  const post = useActor(PostActor).spawn({ at: [x, y] });
  return useActor(DoorActor).spawn({ post }, { at: [x + 50, y] });
}
