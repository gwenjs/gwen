/** All the hero and the enemies share. */
import { defineTrait } from "#gwen/actor";

export const Damageable = defineTrait<{ takeLife(): void }>("damageable");
