import { ENGINE_ENTRY_TARGETS } from "./framework-entries.generated.js";

/** Prefix of an engine entry id: `#gwen/core`, `#gwen/system`. Bare `#gwen` and `#gwenx/…` do not match. */
const ENGINE_ENTRY_PREFIX = "#gwen/";

/** Package a `#gwen/<x>` id without a row is reported against. */
export const ENGINE_ENTRY_PACKAGE = "@gwenjs/core";

/** Whether `specifier` is written as an engine entry, with a row in the table or not. */
export function isEngineEntryId(specifier: string): boolean {
  return specifier.startsWith(ENGINE_ENTRY_PREFIX);
}

/** The module an engine entry id stands for, or `undefined` for an id with no row. */
export function engineEntryTarget(specifier: string): string | undefined {
  return Object.hasOwn(ENGINE_ENTRY_TARGETS, specifier)
    ? ENGINE_ENTRY_TARGETS[specifier]
    : undefined;
}
