import { defineTrait } from "@gwenjs/core/actor";

export const Damageable = defineTrait<{ hit: () => void }>("fixture-damageable");
/** Exported, and no module imports it. */
export const Unused = defineTrait<{ hit: () => void }>("fixture-nobody-uses-me");
