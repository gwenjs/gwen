import { defineScene } from "./gwen";
import * as G from "@gwenjs/core/system";

export const run = defineScene(1);
export const Anchor = G.defineSystem(() => 1);
