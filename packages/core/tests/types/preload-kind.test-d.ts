import { expectTypeOf } from "vitest";
import type { SceneStackEntry, ScenePreloadEvent } from "@gwenjs/schema";

declare const event: ScenePreloadEvent;

expectTypeOf(event.kind).toEqualTypeOf<SceneStackEntry["kind"]>();

export const kind: SceneStackEntry["kind"] = event.kind;
