/**
 * GWEN schema entry point.
 *
 * @module @gwenjs/schema
 */

// ─── types ──────────────────────────────────────────────────────────────────
export type { GwenHookHandler, DeepPartial } from "./config";

// ─── Disposable ──────────────────────────────────────────────────────────────

export type { GwenDisposable, DisposableRegistryBase } from "./disposable";

// ─── Errors ──────────────────────────────────────────────────────────────────

export {
  GwenError,
  GWEN_DOCS_BASE,
  GWEN_ERROR_NAMESPACES,
  errorDocsAnchor,
  errorDocsUrl,
} from "./errors";
export * as CoreErrorCodes from "./core-codes.generated";
export { Types, NUMERIC_ACCESSORS } from "./component-types";
export type {
  SchemaType,
  NumericAccessor,
  ComponentSchema,
  InferSchemaType,
  InferComponent,
  ComponentDefinition,
  ComponentBody,
  ComponentDef,
} from "./component-types";
export type {
  PrefabEntries,
  PrefabSetter,
  PrefabInit,
  PrefabDefinition,
  SpawnPlace,
  SpawnParent,
  SpawnArgs,
  Bare,
  IsBare,
  RuntimeSetter,
} from "./prefab-contracts";
export { GwenPluginNotFoundError, GwenConfigError } from "./plugin-errors";
export type { GwenPluginNotFoundErrorOptions } from "./plugin-errors";
export type {
  GwenErrorLevel,
  GwenErrorPayload,
  GwenErrorTarget,
  GwenErrorBusBase,
  GwenErrorOptions,
} from "./errors";

// ─── Engine contracts ────────────────────────────────────────────────────────

export type {
  EngineErrorBus,
  EngineFrame,
  EngineMemory,
  GwenWasmError,
  MemoryView,
  MemoryViewArray,
  MemoryViewDescriptor,
  MemoryViewType,
  WasmMemoryRegion,
} from "./engine-contracts";

export type { ChunkColumns, QueryChunk, Query, EntityAccessor, LiveQuery } from "./query-types";

export type {
  WasmEngineBase,
  WasmEntityId,
  WasmSurfaceHandle,
  WasmSurfaceSpec,
} from "./wasm-surface";

export type { EngineLocal, GwenPluginEngine, PluginHookBus } from "./plugin-engine";

export type {
  WasmChannelOptions,
  WasmModuleHandle,
  WasmModuleOptions,
  WasmRegionView,
  WasmRingBuffer,
} from "./wasm-module";

// ─── Logger ──────────────────────────────────────────────────────────────────

export type {
  GwenLogLevel,
  GwenLogEntry,
  IGwenLogProvider,
  IGwenLogger,
} from "./logger-structured";

// ─── Plugin ──────────────────────────────────────────────────────────────────

export type {
  HookBusBase,
  GwenEngineBase,
  PluginErrorContext,
  GwenPlugin,
  GwenPluginName,
  GwenPluginRegistry,
  GwenEngineServiceKey,
  GwenEngineServices,
  GwenExtensionApi,
  GwenExtensionRequirement,
  GwenExtensionService,
  GwenPluginServiceKey,
  GwenPluginRequirement,
  GwenPluginHot,
  GwenPluginRequires,
  GwenProvides,
  GwenServiceKey,
  GwenWasmModules,
} from "./plugin";
export { GWEN_PLUGIN_KEYS, GWEN_PLUGIN_LIFECYCLE_HOOKS } from "./plugin-lifecycle";
export type { ForbiddenPluginKey } from "./plugin-lifecycle";

// ─── Entity ──────────────────────────────────────────────────────────────────

export { createEntityId, unpackEntityId, entityIndex, entityGeneration } from "./entity";
export type { EntityId, ComponentType } from "./entity";

// ─── Engine state ────────────────────────────────────────────────────────────

export type { GwenEngineTime, GwenHoldReason } from "./engine-time";
export type {
  EngineStateChangePayload,
  GwenEngineState,
  GwenEngineStateChangeReason,
} from "./engine-state";

// ─── Extensions ──────────────────────────────────────────────────────────────

export type { GwenSceneExtensions, GwenUIExtensions } from "./extensions";
export type {
  GwenOverlaySceneName,
  GwenSceneName,
  GwenSceneOverlays,
  GwenSceneRegistry,
} from "./scene-names";
export type {
  GwenSceneNavigator,
  GwenSceneParams,
  NavigationRefusal,
  NavigationResult,
  SceneEnterInfo,
  SceneExitInfo,
  SceneGuard,
  SceneGuardVerdict,
  SceneOverlayKind,
  SceneParamsArgs,
  SceneParamsOf,
  SceneReplaceArgs,
  SceneStackEntry,
} from "./scene-nav";
export type { GwenSceneOptions } from "./scene-options";

// ─── Zones ───────────────────────────────────────────────────────────────────

export type {
  GwenZoneArea,
  GwenZoneEvent,
  GwenZoneFocus,
  GwenZoneStatus,
  GwenZoneStreamer,
} from "./zones";

// ─── Hook map ────────────────────────────────────────────────────────────────

export type { HookHandlerMap, InferHooks } from "./hook-types";
export { GWEN_FRAMEWORK_HOOK_NAMESPACES, GWEN_RESERVED_HOOK_NAMESPACES } from "./runtime-hooks";
export type {
  EngineErrorPayload,
  FrameworkHookNamespace,
  GwenRuntimeHookName,
  GwenRuntimeHooks,
  GwenUserHookName,
  HookMapKeyErrors,
  IsHookName,
  PluginErrorEvent,
  ReservedHookNamespace,
  ScenePreloadEvent,
  ScenePreloadProgress,
  ServiceChangeEvent,
  ServiceChangeReason,
} from "./runtime-hooks";

// ─── Renderer contract ───────────────────────────────────────────────────────

export { RENDERER_CONTRACT_VERSION, RENDER_VIEW_MATRIX_LENGTH } from "./renderer";
export type {
  CameraProjection,
  CameraState,
  CameraStateStore,
  LayerDef,
  LayerHost,
  RenderView,
  RendererKind,
  RendererLayerStats,
  RendererRendererStats,
  RendererService,
  RendererStats,
  RendererStatsCollector,
  ScreenInfoStore,
  ScreenSizeProvider,
  SurfaceRendererService,
  Vec3Like,
  ViewportBounds,
  ViewportBoundsProvider,
  ViewportContext,
  ViewportPixels,
  ViewportRegion,
  ViewportScreenInfo,
  ViewportStore,
  WorldTransform,
} from "./renderer";

// ─── Assets contract ─────────────────────────────────────────────────────────

export type { AssetKind, AssetRef, AssetValue, AssetValueMap, AssetsService } from "./assets";

// ─── Drawing contract ────────────────────────────────────────────────────────

export type {
  BoxLook,
  HexColor,
  HudEntry,
  ImageLook,
  Look,
  LookSubject,
  VisualEntry,
  VisualHandle,
  VisualStyle,
} from "./visual";
export type {
  BackdropEntry,
  BackdropHandle,
  BackdropStyle,
  SceneryLook,
  TileGrid,
  TilesHandle,
  TilesLook,
} from "./backdrop";
export type { GwenContractEntries, GwenImplements } from "./contract-entries";

// ─── Save storage ────────────────────────────────────────────────────────────

export type { SaveStorage } from "./save-storage";

// ─── Transform 2D ────────────────────────────────────────────────────────────

export { TRANSFORM_2D_SERVICE, TRANSFORM_3D_SERVICE } from "./transforms";
export type {
  TransformReader2D,
  TransformReader3D,
  TransformRef2D,
  TransformRef3D,
  TransformSample2D,
  TransformSample3D,
} from "./transforms";

// ─── Introspection ───────────────────────────────────────────────────────────

export {
  GWEN_INTROSPECTION_DEFAULT_MAX_PAGE,
  GWEN_INTROSPECTION_ERROR_CODES,
  GWEN_INTROSPECTION_SERVICE,
  GWEN_INTROSPECTION_VERSION,
} from "./introspection";
export type {
  GwenIntrospection,
  GwenIntrospectionComponent,
  GwenIntrospectionEntity,
  GwenIntrospectionEntityPage,
  GwenIntrospectionHookCount,
  GwenIntrospectionLimits,
  GwenIntrospectionPageInvalid,
  GwenIntrospectionPageRequest,
  GwenIntrospectionPlugin,
  GwenIntrospectionRevisions,
  GwenIntrospectionService,
  GwenIntrospectionSnapshot,
  GwenIntrospectionSystem,
} from "./introspection";

// ─── Physics debug ───────────────────────────────────────────────────────────

export type {
  ColliderOverlayService,
  DebugCollider2D,
  DebugCollider3D,
  DebugRay2D,
  PhysicsDebug2D,
  PhysicsDebug3D,
} from "./physics-debug";

// ─── Scope ───────────────────────────────────────────────────────────────────

export type {
  GwenScopeType,
  GwenScopeMeta,
  GwenScopeState,
  IGwenScope,
  ScopeEndReason,
  SpawnAfterScopeEndDetail,
} from "./scope";

// ─── Engine config ───────────────────────────────────────────────────────────

export { ENGINE_DEFAULTS, checkEngineConfig, formatReceived } from "./engine-config";
export type { GwenEngineConfig, GwenConfigIssue, GwenCoreBuildName } from "./engine-config";

// ─── Module ──────────────────────────────────────────────────────────────────

export type {
  AutoImport,
  VitePlugin,
  ViteUserConfig,
  GwenBuildHooks,
  GwenBaseConfig,
  GwenKit,
  GwenModuleDefinition,
  GwenModule,
  AnyGwenModule,
  PluginDeclaration,
} from "./module";
export type {
  GwenBroughtModules,
  GwenModuleBare,
  GwenModuleCall,
  GwenOptionalSlot,
  GwenSlotOverrides,
} from "./module-slots";

// ─── Constant calls ──────────────────────────────────────────────────────────

export type { GwenConstantCall, GwenConstantReport } from "./constant-call";

// ─── Definers ────────────────────────────────────────────────────────────────

export type { GwenDefiner } from "./definer";

// ─── Source transform ────────────────────────────────────────────────────────

export type {
  GwenSourceRange,
  GwenAstNode,
  GwenImportBinding,
  GwenAstArgument,
  GwenCallSite,
  GwenTransformEdit,
  GwenErrorCodeString,
  GwenTransformContext,
  GwenSourceTransform,
} from "./source-transform";

// ─── Framework range ─────────────────────────────────────────────────────────

export { CORE_RANGE } from "./core-range";
export { FRAMEWORK_RANGES } from "./framework-ranges.generated";

// ─── Build features ──────────────────────────────────────────────────────────

export { GWEN_ENGINE_FEATURES } from "./features";
export type {
  GwenFeatureDeclaration,
  GwenFeatureName,
  GwenFeatureRegistry,
  GwenFeatureRule,
  GwenFeaturesConfig,
  GwenModuleFeature,
} from "./features";
