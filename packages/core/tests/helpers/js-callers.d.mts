import type { createSystemHandle } from "../../src/scene/runtime/system-handle";
import type { useSystem } from "../../src/scene/runtime/scene-context";
import type { useSceneRouter } from "../../src/router/uses/use-scene-router";
import type { defineSystem } from "../../src/system/runtime/define-system";
import type { defineComponent } from "../../src/schema";
import type { defineActor } from "../../src/actor/runtime/define-actor";
import type { definePrefab } from "../../src/actor/runtime/define-prefab";
import type { isEntityDormant } from "../../src/index";

export declare function defineSystemWithoutSetup(name: unknown): ReturnType<typeof defineSystem>;
export declare function defineComponentWithoutFactory(
  name: unknown,
): ReturnType<typeof defineComponent>;
export declare function defineActorWithoutFactory(
  name: unknown,
  prefab: unknown,
): ReturnType<typeof defineActor>;
export declare function defineActorWithPrefabOnly(prefab: unknown): ReturnType<typeof defineActor>;
export declare function defineActorWithTwoFunctions(
  prefab: unknown,
  first: unknown,
  second: unknown,
): ReturnType<typeof defineActor>;
export declare function definePrefabOf(entries: unknown): ReturnType<typeof definePrefab>;
export declare function useSceneRouterOf(definition: unknown): ReturnType<typeof useSceneRouter>;
export declare function createSystemHandleOf(
  plugin: unknown,
): ReturnType<typeof createSystemHandle>;
export declare function useSystemOf(plugin: unknown): ReturnType<typeof useSystem>;
export declare function isEntityDormantOf(
  engine: unknown,
  id: unknown,
): ReturnType<typeof isEntityDormant>;
export declare function overwriteSnapshot(service: unknown): void;
export declare function addExtra(service: unknown): void;
export declare function removeVersion(service: unknown): void;
export declare function levelOf(handle: unknown): unknown;
export declare function lengthOf(handle: unknown): unknown;
export declare function whoamiOf(handle: unknown): unknown;
