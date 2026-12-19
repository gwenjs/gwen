import { defineLayout } from "./gwen";
import * as G from "@gwenjs/core/system";

export const run = defineLayout(1);
export const Anchor = G.defineSystem(() => 1);
