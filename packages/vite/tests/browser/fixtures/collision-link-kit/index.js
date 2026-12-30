/**
 * A kit of groups only, built JavaScript. A game installs it under two names and links groups of
 * one to groups of the other. Its table links `friend` to `hero`.
 */
import { defineCollisions } from "@gwenjs/physics2d";

export const Kit = defineCollisions({ hero: [], foe: [], rock: [], coin: [], friend: ["hero"] });
