/**
 * The zone error codes, written by hand: the table rows are `constant: false`, so no constant of
 * `CoreErrorCodes` and no code text reaches a build that never imports `@gwenjs/core/zone`.
 */
export const ZoneErrorCodes = {
  OPTIONS: "CORE:ZONE_OPTIONS",
  UNKNOWN: "CORE:ZONE_UNKNOWN",
  LOAD_FAILED: "CORE:ZONE_LOAD_FAILED",
  UNLOAD_FAILED: "CORE:ZONE_UNLOAD_FAILED",
  UNLOADED: "CORE:ZONE_UNLOADED",
  HOOK_FAILED: "CORE:ZONE_HOOK_FAILED",
} as const;
