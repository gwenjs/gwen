import { defineTrait } from "@gwenjs/core/actor";

/** A kit that ships a trait: its `.d.ts` names the type with no key of core. */
export const Damageable = defineTrait<{ hit: (amount: number) => void }>("kit-damageable");
export const traits = { Damageable };
export function makeTrait() {
  return defineTrait<{ hp: number }>("kit-made");
}
