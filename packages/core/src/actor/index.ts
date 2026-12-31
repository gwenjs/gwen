// packages/core/src/actor/index.ts

// Actor definition + lifecycle composables
export {
  defineActor,
  onStart,
  onDestroy,
  onRelease,
  onReset,
  onEnable,
  onDisable,
  useEntityId,
  tryUseEntityId,
} from "./runtime/define-actor";
export { useSelf } from "./runtime/use-self";
export type { ActorSelf } from "./runtime/use-self";
export { useStates } from "./runtime/use-states";
export type { State, States } from "./runtime/use-states";
export { onFactoryEnd } from "./runtime/lifecycle";

// Prefab
export { definePrefab } from "./runtime/define-prefab";

// Actor composables
export { useActor, usePrefab } from "./runtime/use-actor";
export { defineLayout } from "./runtime/define-layout";
export { useLayout } from "./runtime/use-layout";
export { useTransform } from "./runtime/use-transform";
export { useTransform3D } from "./runtime/use-transform3d";
export { useChildren } from "./runtime/use-children";
export type { ChildrenHandle } from "./runtime/use-children";
export { watchActorLeaks } from "./runtime/watch-actor-leaks";
export { placeActor, placeGroup, placePrefab } from "./runtime/place";

// Actor Pool
export { defineActorPool, useActorPool, PoolExhaustedError } from "./runtime/pool/index";
export type {
  ActorPool,
  ActorPoolDefinition,
  PoolOptions,
  PoolStats,
  PoolHooks,
  CustomScope,
} from "./runtime/pool/index";

// Types
export type { ActorHandle, PrefabHandle } from "./runtime/use-actor";
export type { ScopeEndReason, SpawnAfterScopeEndDetail } from "@gwenjs/schema";
export type { TransformHandle } from "./runtime/use-transform";
export type { Transform3DHandle } from "./runtime/use-transform3d";
export type { WatchActorLeaksOptions } from "./runtime/watch-actor-leaks";
export type { PrefabDefinition, PrefabEntries, PrefabOptions } from "./runtime/define-prefab";
export type { PrefabInit, PrefabSetter, SpawnArgs, SpawnPlace } from "@gwenjs/schema";
export type {
  ActorDefinition,
  ActorInstance,
  ActorPlugin,
  PlaceHandle,
  LayoutDefinition,
  LayoutHandle,
  UseLayoutOptions,
  UpdateFn,
  RenderFn,
  VoidFn,
} from "./runtime/types";
export { useActorQuery } from "./runtime/use-actor-query";
export { useActorLookup } from "./runtime/use-actor-lookup";
export type { ActorLookup } from "./runtime/use-actor-lookup";
export { defineTrait, useTrait, useTraitOf } from "./runtime/trait";
export type { Trait } from "./runtime/trait";
