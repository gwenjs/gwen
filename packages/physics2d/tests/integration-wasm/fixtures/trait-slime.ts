/** An enemy that knows the trait only. */
import { defineActor, definePrefab, useTrait } from "#gwen/actor";
import { useSphereCollider, useStaticBody } from "../../../src/index";
import { Damageable } from "./trait-damageable";

export const Slime = defineActor(definePrefab([]), () => {
  useStaticBody();
  useSphereCollider({ radius: 0.5 });
  let lives = 3;
  useTrait(Damageable, { takeLife: () => void lives-- });
  return { lives: () => lives };
});
