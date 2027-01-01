/**
 * Contract entries: `#gwen/<entry>` ids that a package imports without naming who provides them.
 * The build links each one to the module of the project that implements it. Types only.
 *
 * @module
 */
import type { BackdropEntry } from "./backdrop.js";
import type { HudEntry, VisualEntry } from "./visual.js";

/**
 * What each contract entry exports: entry name (`visual` for `#gwen/visual`) to an interface whose
 * members are the functions of the entry. An entry is all or nothing: the module that implements it
 * exports every member. A new kind of drawing is a new entry: a package adds its own by declaration merging.
 */
export interface GwenContractEntries {
  visual: VisualEntry;
  hud: HudEntry;
  backdrop: BackdropEntry;
}

/**
 * The entries a module implements: entry name to the file that exports it, a package specifier
 * (`"@gwenjs/renderer-html/visual"`) or a path from the project root.
 */
export type GwenImplements = { readonly [Entry in keyof GwenContractEntries]?: string };
