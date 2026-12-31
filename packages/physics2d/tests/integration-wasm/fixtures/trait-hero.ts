/** A hero that hurts whatever is damageable. It imports no enemy. */
import { defineActor, definePrefab, useTraitOf } from "#gwen/actor";
import { onContact, useDynamicBody, useSphereCollider } from "../../../src/index";
import { Damageable } from "./trait-damageable";

export const Hero = defineActor(definePrefab([]), () => {
  useDynamicBody({ fixedRotation: true });
  useSphereCollider({ radius: 1 });
  const damageable = useTraitOf(Damageable);
  onContact((other) => damageable(other)?.takeLife());
});
