/**
 * Plain JavaScript callers of the public API with an argument the types reject. This file is not
 * type checked, so each function is a literal call; `js-callers.d.mts` gives it its types.
 * No function here takes a name, a key or a function to call: one function is one call.
 */
import { createSystemHandle } from "../../src/scene/runtime/system-handle";
import { useSystem } from "../../src/scene/runtime/scene-context";
import { useSceneRouter } from "../../src/router/uses/use-scene-router";
import { defineSystem } from "../../src/system/runtime/define-system";
import { defineComponent } from "../../src/schema";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { isEntityDormant } from "../../src/index";

export function defineSystemWithoutSetup(name) {
  return defineSystem(name);
}

export function defineComponentWithoutFactory(name) {
  return defineComponent(name);
}

export function defineActorWithoutFactory(name, prefab) {
  return defineActor(name, prefab);
}

export function defineActorWithPrefabOnly(prefab) {
  return defineActor(prefab);
}

export function defineActorWithTwoFunctions(prefab, first, second) {
  return defineActor(prefab, first, second);
}

export function definePrefabOf(entries) {
  return definePrefab(entries);
}

export function useSceneRouterOf(definition) {
  return useSceneRouter(definition);
}

export function createSystemHandleOf(plugin) {
  return createSystemHandle(plugin);
}

export function useSystemOf(plugin) {
  return useSystem(plugin);
}

export function isEntityDormantOf(engine, id) {
  return isEntityDormant(engine, id);
}

export function overwriteSnapshot(service) {
  service.snapshot = null;
}

export function addExtra(service) {
  service.extra = 1;
}

export function removeVersion(service) {
  delete service.version;
}

export function levelOf(handle) {
  return handle.level;
}

export function lengthOf(handle) {
  return handle.length;
}

export function whoamiOf(handle) {
  return handle.whoami();
}
