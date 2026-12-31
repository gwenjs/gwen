// packages/kit/src/module/index.ts
//
// Public entry point for module authors: import from '@gwenjs/kit/module'.
// Types are sourced from @gwenjs/schema; the factory function from define-module.

export { defineGwenModule, validateGwenModule } from "../define-module.js";
export { GwenModuleDefinitionError } from "../module-errors.js";
export { isGwenModuleBare, isGwenModuleCall, moduleValueName, optionalModule } from "./factory.js";
export type { GwenModuleBare, GwenModuleCall, GwenModuleFactory } from "./factory.js";

export type {
  GwenModule,
  AnyGwenModule,
  GwenModuleDefinition,
  GwenBroughtModules,
  GwenOptionalSlot,
  GwenSlotOverrides,
  GwenKit,
  GwenBuildHooks,
  GwenBaseConfig,
  PluginDeclaration,
  GwenSourceRange,
  GwenAstNode,
  GwenImportBinding,
  GwenAstArgument,
  GwenCallSite,
  GwenTransformEdit,
  GwenErrorCodeString,
  GwenTransformContext,
  GwenSourceTransform,
  GwenConstantCall,
  GwenConstantReport,
  GwenDefiner,
} from "@gwenjs/schema";
