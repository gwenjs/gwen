import { expectTypeOf } from "vitest";

import type { GwenEngine } from "../../src/engine/types/engine";
import { useService } from "../../src/system/runtime/define-system";
import { SCENE_REGISTRAR_KEY } from "../../src/actor/runtime/scene-registrar-key";
import type { SceneRegistrar } from "../../src/actor/runtime/scene-registrar-key";

declare const engine: GwenEngine;

expectTypeOf(engine.inject("scene:registrar")).toEqualTypeOf<SceneRegistrar>();
expectTypeOf(engine.inject(SCENE_REGISTRAR_KEY)).toEqualTypeOf<SceneRegistrar>();
expectTypeOf(useService("scene:registrar")).toEqualTypeOf<SceneRegistrar>();

// @ts-expect-error unknown service key
engine.inject("not-a-service");
// @ts-expect-error unknown service key
useService("not-a-service");
