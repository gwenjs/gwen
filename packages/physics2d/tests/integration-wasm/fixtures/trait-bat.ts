/** A second enemy, of another definition, that knows the trait only. */
import { defineActor, definePrefab, useTrait } from "#gwen/actor";
import { useSphereCollider, useStaticBody } from "../../../src/index";
import { Damageable } from "./trait-damageable";

export const Bat = defineActor(definePrefab([]), () => {
  useStaticBody();
  useSphereCollider({ radius: 0.5 });
  let lives = 2;
  useTrait(Damageable, { takeLife: () => void lives-- });
  return { lives: () => lives };
});
