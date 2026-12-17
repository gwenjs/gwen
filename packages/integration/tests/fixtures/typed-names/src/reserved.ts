import type { GwenRuntimeHookName } from "@gwenjs/schema";
import { expectTypeOf } from "vitest";

expectTypeOf<Extract<GwenRuntimeHookName, `engine:${string}` | `entity:${string}`>>().toEqualTypeOf<
  | "engine:after-update"
  | "engine:afterTick"
  | "engine:before-update"
  | "engine:error"
  | "engine:init"
  | "engine:memory-grow"
  | "engine:pause"
  | "engine:render"
  | "engine:resume"
  | "engine:start"
  | "engine:state-change"
  | "engine:stop"
  | "engine:tick"
  | "engine:timescale"
  | "engine:update"
  | "entity:destroy"
  | "entity:spawn"
>();
