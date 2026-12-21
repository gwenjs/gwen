/**
 * Core ECS prefab primitives.
 *
 * A prefab declares the component layout of an entity upfront, enabling
 * the engine to batch-process all instances using cache-friendly SoA iteration.
 *
 * Prefabs are pure data — they have no lifecycle or behaviour.
 * Use `defineActor` from `@gwenjs/core/scene` to attach behaviour.
 *
 * @example
 * ```typescript
 * import { definePrefab } from '@gwenjs/core'
 *
 * export const EnemyPrefab = definePrefab([
 *   { def: Position, defaults: { x: 0, y: 0 } },
 *   { def: Health,   defaults: { hp: 100 } },
 * ])
 * ```
 */

import { GwenError, type GwenPrefabExtensions } from "@gwenjs/schema";

import { isComponentDefinition } from "../../core/component-type-normalizer";
import { CoreErrorCodes } from "../../errors.generated";
import { isRecord } from "../../utils/guards";
import type { InferComponent } from "../../schema";
import type { ComponentDef } from "../../system/runtime/define-system";

// ─── Types ────────────────────────────────────────────────────────────────────

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never;

/** One prefab slot per component. Tuple methods stay as they are. */
export type PrefabEntries<E extends readonly ComponentDef[]> = {
  [I in keyof E]: { def: E[I]; defaults: Partial<InferComponent<E[I]>> };
};

/**
 * Flat field bag merged into every component at spawn.
 * Matches the runtime shallow merge of one overrides object into each component.
 * `InferComponent` is not distributive, so the union is split before the intersection.
 */
type InferComponentUnion<D> = D extends ComponentDef ? InferComponent<D> : never;

export type PrefabOverrides<E extends readonly ComponentDef[]> = Partial<
  UnionToIntersection<InferComponentUnion<E[number]>>
>;

/**
 * Defines the memory layout of an entity: a list of components + their default values.
 * Produced by `definePrefab()`.
 */
export interface PrefabDefinition<E extends readonly ComponentDef[]> {
  /** Debug name (injected by the Vite transform at build time, else `'anonymous'`). */
  readonly __prefabName__: string;
  /** Declared components, in insertion order. */
  readonly components: PrefabEntries<E>;
  /** Plugin data carried into `prefab:instantiate`. Shared empty object when omitted. */
  readonly extensions: Readonly<Partial<GwenPrefabExtensions>>;
}

/** One frozen object for every prefab that declares no extensions. */
const EMPTY_PREFAB_EXTENSIONS: Readonly<Partial<GwenPrefabExtensions>> = Object.freeze({});

type SlotOf<T> = T extends { def: infer D extends ComponentDef }
  ? { def: D; defaults: Partial<InferComponent<D>> }
  : never;

type EntryInput<T> =
  T extends PrefabDefinition<readonly ComponentDef[]>
    ? T
    : T extends SlotOf<T>
      ? SlotOf<T>
      : T extends ComponentDef
        ? T
        : never;

type EntriesInput<T extends readonly unknown[]> = { [I in keyof T]: EntryInput<T[I]> };

type DefsOf<T> =
  T extends PrefabDefinition<infer E>
    ? E
    : T extends { def: infer D extends ComponentDef }
      ? readonly [D]
      : T extends ComponentDef
        ? readonly [T]
        : readonly [];

type Flatten<T extends readonly unknown[]> = number extends T["length"]
  ? DefsOf<T[number]>[number][]
  : T extends readonly [infer H, ...infer R]
    ? [...DefsOf<H>, ...Flatten<R>]
    : readonly [];

type Dedupe<
  T extends readonly ComponentDef[],
  Seen extends readonly ComponentDef[] = [],
  Names = never,
> = number extends T["length"]
  ? T
  : T extends readonly [infer H extends ComponentDef, ...infer R extends readonly ComponentDef[]]
    ? string extends H["name"]
      ? Dedupe<R, [...Seen, H], Names>
      : H["name"] extends Names
        ? Dedupe<R, Seen, Names>
        : Dedupe<R, [...Seen, H], Names | H["name"]>
    : Seen;

type Resolved<T extends readonly unknown[]> = Dedupe<Flatten<T>>;

interface BuiltSlot {
  def: ComponentDef;
  defaults: Record<string, unknown>;
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPrefabValue(value: object): value is PrefabDefinition<readonly ComponentDef[]> {
  return isRecord(value) && Array.isArray(value.components) && plainObject(value.extensions);
}

function isSlotValue(
  value: object,
): value is { def: ComponentDef; defaults: Record<string, unknown> } {
  return isRecord(value) && isComponentDefinition(value.def) && plainObject(value.defaults);
}

function copyDefaults(defaults: object): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(defaults)) copy[key] = value;
  return copy;
}

function addSlot(
  slots: BuiltSlot[],
  indexByName: Map<string, number>,
  def: ComponentDef,
  defaults: object,
): void {
  const copy = copyDefaults(defaults);
  const found = indexByName.get(def.name);
  if (found === undefined) {
    indexByName.set(def.name, slots.length);
    slots.push({ def, defaults: copy });
    return;
  }
  const current = slots[found];
  if (current === undefined) return;
  current.def = def;
  current.defaults = { ...current.defaults, ...copy };
}

/** What a built prefab was made from, per prefab: its prefabs as given, its slots as copies. */
type PrefabSource = PrefabDefinition<readonly ComponentDef[]> | BuiltSlot;

/**
 * The sources of every prefab `definePrefab` built. A prefab expands from its sources, not from
 * its flat slots, so one base reached by two paths expands once. Shared by every engine.
 */
const sourcesOf = new WeakMap<object, readonly PrefabSource[]>();

interface Build {
  readonly slots: BuiltSlot[];
  readonly indexByName: Map<string, number>;
  readonly expanded: Set<object>;
}

function expandPrefab(build: Build, prefab: PrefabDefinition<readonly ComponentDef[]>): void {
  if (build.expanded.has(prefab)) return;
  build.expanded.add(prefab);
  const sources = sourcesOf.get(prefab);
  if (sources === undefined) {
    for (const slot of prefab.components) {
      addSlot(build.slots, build.indexByName, slot.def, slot.defaults);
    }
    return;
  }
  for (const source of sources) {
    if (isPrefabValue(source)) expandPrefab(build, source);
    else addSlot(build.slots, build.indexByName, source.def, source.defaults);
  }
}

function invalidEntry(index: number): never {
  throw new GwenError(
    CoreErrorCodes.INVALID_COMPONENT_TYPE,
    `definePrefab entry ${index} is not a component, a { def, defaults } slot, or a prefab.`,
    { composable: "definePrefab" },
  );
}

function mergeExtensions(
  sources: readonly Readonly<Partial<GwenPrefabExtensions>>[],
): Readonly<Partial<GwenPrefabExtensions>> {
  const unique: Readonly<Partial<GwenPrefabExtensions>>[] = [];
  for (const source of sources) {
    if (Object.keys(source).length > 0 && unique.indexOf(source) === -1) unique.push(source);
  }
  const only = unique[0];
  if (only === undefined) return EMPTY_PREFAB_EXTENSIONS;
  if (unique.length === 1) return only;
  const merged: Partial<GwenPrefabExtensions> = {};
  for (const source of sources) Object.assign(merged, source);
  return Object.freeze(merged);
}

// ─── Implementation ───────────────────────────────────────────────────────────

/**
 * Declares the ECS component layout for an entity or actor.
 *
 * Each entry is a bare component, a `{ def, defaults }` slot, or a prefab.
 * Prefabs expand in order. One slot per component, at its first place. Later defaults win.
 * Each prefab expands once.
 * A base listed again does not undo an override of a derived prefab.
 *
 * @param entries - Bare components, slots, or prefabs.
 * @param options - Optional `extensions` carried into `prefab:instantiate`. Own keys win.
 * @throws {GwenError} code `CORE:INVALID_COMPONENT_TYPE` when an entry is not a component, a `{ def, defaults }` slot, or a prefab.
 *
 * @example
 * ```typescript
 * export const EnemyPrefab = definePrefab([
 *   { def: Position, defaults: { x: 0, y: 0 } },
 *   { def: Health,   defaults: { hp: 100 } },
 * ])
 * ```
 */
export function definePrefab<const In extends readonly unknown[]>(
  entries: In & EntriesInput<In>,
  options?: { readonly extensions?: Readonly<Partial<GwenPrefabExtensions>> },
): PrefabDefinition<Resolved<In>> {
  const build: Build = { slots: [], indexByName: new Map(), expanded: new Set() };
  const sources: PrefabSource[] = [];
  const extensionSources: Readonly<Partial<GwenPrefabExtensions>>[] = [];

  for (let index = 0; index < entries.length; index += 1) {
    const entry: unknown = entries[index];
    if (typeof entry === "object" && entry !== null) {
      if (isPrefabValue(entry)) {
        sources.push(entry);
        expandPrefab(build, entry);
        extensionSources.push(entry.extensions);
        continue;
      }
      if (isSlotValue(entry)) {
        sources.push({ def: entry.def, defaults: copyDefaults(entry.defaults) });
        addSlot(build.slots, build.indexByName, entry.def, entry.defaults);
        continue;
      }
    }
    if (isComponentDefinition(entry)) {
      sources.push({ def: entry, defaults: {} });
      addSlot(build.slots, build.indexByName, entry, {});
      continue;
    }
    invalidEntry(index);
  }

  if (options?.extensions !== undefined) extensionSources.push(options.extensions);

  const built = Object.freeze({
    __prefabName__: "anonymous",
    components: build.slots as PrefabEntries<Resolved<In>>, // boundary: the built list is a plain array; PrefabEntries<E> is the mapped tuple of the same slots
    extensions: mergeExtensions(extensionSources),
  });
  sourcesOf.set(built, sources);
  return built;
}
