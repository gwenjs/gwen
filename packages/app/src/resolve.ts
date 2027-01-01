/**
 * @file @gwenjs/app/resolve — Node.js-only server-side exports.
 *
 * This sub-path export contains APIs that depend on Node.js built-ins
 * (c12, fs, etc.) and must NEVER be imported from browser-side code.
 *
 * Used by the CLI (`gwen prepare`, `gwen dev`) — never in gwen.config.ts.
 *
 * @example
 * ```typescript
 * // In CLI code (Node.js only):
 * import { resolveGwenConfig, GwenApp } from '@gwenjs/app/resolve'
 * ```
 */

export { resolveGwenConfig } from "./config";
export { resolveModuleEntry } from "./module-entry";
export { AppErrorCodes } from "./error-codes";
export { GwenAppConfigError } from "./config-error";
export { loadRawGwenConfig, GwenConfigLoadError } from "./config-loader";
export type { RawGwenConfig } from "./config-loader";
/** @internal The reader of `@gwenjs/vite` for the `./module` entry of a package. */
export { importUserFile } from "./two-step-import";
/** @internal The saved files that Node holds at their old version, for `gwen dev`. */
export { changedSinceRead } from "./two-step-import";
export type { GwenUserConfig, ResolvedGwenConfig, GwenModuleEntry, GwenBuildHooks } from "./types";
export { GwenApp } from "./app";
export type { ProjectInspection } from "./module-inspect";
export type { InstalledModule } from "./module-graph";
export type { OptionSource } from "./module-sources";
export { inferModuleName, scanLocalModuleFiles } from "./local-modules";
export { resolveCoreBuild } from "./core-build";
export type { CoreBuildDeclaration, CoreBuildResolution } from "./core-build";
export { GwenPackageError } from "./package-error";
export { gameFolders, readListedPackages, readPackageIssues } from "./package-issues";
export type { PackageIssue } from "./package-issues";
