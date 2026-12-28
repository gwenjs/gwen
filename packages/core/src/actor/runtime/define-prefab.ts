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

import { GwenError } from "@gwenjs/schema";
import type { Bare, IsBare, PrefabDefinition, PrefabEntries, PrefabInit } from "@gwenjs/schema";

import { isComponentDefinition } from "../../core/component-type-normalizer";
import { CoreErrorCodes } from "../../errors.generated";
import { isRecord } from "../../utils/guards";
import type { InferComponent } from "../../schema";
import type { ComponentDef } from "../../system/runtime/define-system";

/** The build flag of `init` (undefined in tests and plain Node: on). Off: no prefab of the build has one. */
export const PREFAB_INIT: boolean =
  typeof __GWEN_PREFAB_INIT__ !== "undefined" ? __GWEN_PREFAB_INIT__ : true;

// ─── Types ────────────────────────────────────────────────────────────────────

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never;

export type { PrefabDefinition, PrefabEntries };

/** Any prefab, whatever its props. @internal */
export type AnyPrefab = PrefabDefinition<readonly ComponentDef[], unknown>;

/** Props of one entry: those a base prefab declares for its `init`, else none. */
type PropsOfEntry<T> =
  T extends PrefabDefinition<readonly ComponentDef[], infer P>
    ? [P] extends [void]
      ? never
      : IsBare<P> extends true
        ? never
        : P
    : never;

/** True for a base prefab whose `init` declares no props. */
type IsBareEntry<T> =
  T extends PrefabDefinition<readonly ComponentDef[], infer P> ? IsBare<P> : false;

/** `true`, or a union with it: the options hold an `init`, or a base `init` declares no props. */
type HasInit<O, In extends readonly unknown[]> = O extends { init: unknown }
  ? true
  : IsBareEntry<In[number]>;

/** An `init` that declares no props takes `Bare`: a lone place is refused. */
type SpawnProps<Props, Init> = [unknown extends Props ? void : Props] extends [void]
  ? true extends Init
    ? Bare
    : void
  : Props;

/** Refuses a key `PrefabOptions` does not name: inferring `O` drops the excess property check. */
type NoOtherKeys<O> = Record<
  Exclude<keyof O, keyof PrefabOptions<unknown, ComponentDef>>,
  "not a definePrefab option"
>;

/** What a prefab must accept: the props of every base. `unknown` when no base takes any. */
type BaseProps<In extends readonly unknown[]> = [PropsOfEntry<In[number]>] extends [never]
  ? unknown
  : UnionToIntersection<PropsOfEntry<In[number]>>;

/** When the own props miss a base prop, `options` needs a key whose name is the message. */
type BasePropsCheck<P, B> = [P] extends [B]
  ? unknown
  : { readonly "init(props): props must include the base prefab props": B };

/** Options of {@link definePrefab}. */
export interface PrefabOptions<Props, D extends ComponentDef> {
  /**
   * Names the prefab in error messages: an invalid entry, and the messages of `init`, which
   * also name the actor that spawns it. `'anonymous'` when absent: the messages of `init` then
   * name the actor only. An empty string is no name in the messages of `init`.
   */
  readonly name?: string;
  /**
   * Writes the spawn props into the rows of one spawn, before the entity exists. Runs on every
   * actor spawn, `usePrefab` spawn and `placePrefab`. A field it does not write keeps its default. It is synchronous and writes only
   * through `set`. The init of each base prefab runs first, a base reached twice once.
   */
  readonly init?: PrefabInit<Props, D>;
}

type SlotOf<T> = T extends { def: infer D extends ComponentDef }
  ? { def: D; defaults: Partial<InferComponent<D>> }
  : never;

type EntryInput<T> = T extends AnyPrefab
  ? T
  : T extends SlotOf<T>
    ? SlotOf<T>
    : T extends ComponentDef
      ? T
      : never;

type EntriesInput<T extends readonly unknown[]> = { [I in keyof T]: EntryInput<T[I]> };

type DefsOf<T> =
  T extends PrefabDefinition<infer E, unknown>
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

/** The name of a prefab that has no `options.name`. @internal */
export const ANONYMOUS = "anonymous";

function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPrefabValue(value: object): value is AnyPrefab {
  return (
    isRecord(value) && typeof value.__prefabName__ === "string" && Array.isArray(value.components)
  );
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

/**
 * An init as the runtime calls it. Taken from the method of {@link AnyPrefab}, so a typed init of
 * any props fits it, with no cast.
 */
type InitStep = NonNullable<AnyPrefab["init"]>;

/** The init steps of every prefab `definePrefab` built: its bases first, then its own, each once. */
const stepsOf = new WeakMap<object, readonly InitStep[]>();

/** What a built prefab was made from, per prefab: its prefabs as given, its slots as copies. */
type PrefabSource = AnyPrefab | BuiltSlot;

/**
 * The sources of every prefab `definePrefab` built. A prefab expands from its sources, not from
 * its flat slots, so one base reached by two paths expands once. Shared by every engine.
 */
const sourcesOf = new WeakMap<object, readonly PrefabSource[]>();

interface Build {
  readonly steps: InitStep[];
  readonly slots: BuiltSlot[];
  readonly indexByName: Map<string, number>;
  readonly expanded: Set<object>;
}

function addSteps(build: Build, prefab: AnyPrefab): void {
  for (const step of stepsOf.get(prefab) ?? []) {
    if (!build.steps.includes(step)) build.steps.push(step);
  }
}

function expandPrefab(build: Build, prefab: AnyPrefab): void {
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

/**
 * One init for the steps: none, the step itself, or one call of each in order. The composed init
 * returns the first promise a step returned, so the check of an `async init` still sees it.
 */
function composeSteps(steps: readonly InitStep[]): InitStep | undefined {
  if (steps.length <= 1) return steps[0];
  return (props, set) => {
    let promise: unknown;
    for (const step of steps) {
      const out: unknown = step(props, set);
      if (promise === undefined && typeof out === "object" && out !== null && "then" in out) {
        promise = out;
      }
    }
    return promise;
  };
}

function invalidEntry(index: number, name: string): never {
  const of = name === ANONYMOUS ? "" : ` of "${name}"`;
  throw new GwenError(
    CoreErrorCodes.INVALID_COMPONENT_TYPE,
    `definePrefab entry ${index}${of} is not a component, a { def, defaults } slot, or a prefab.`,
    { composable: "definePrefab" },
  );
}

// ─── Implementation ───────────────────────────────────────────────────────────

/**
 * Declares the ECS component layout for an entity or actor.
 *
 * Each entry is a bare component, a `{ def, defaults }` slot, or a prefab.
 * Prefabs expand in order. One slot per component, at its first place. Later defaults win.
 * Each prefab expands once.
 * A base listed again does not undo an override of a derived prefab.
 * The `init` of each base prefab runs first, in list order, a base reached twice once; the own `init` runs last.
 * The props of the prefab include those of its bases.
 * An `init` that declares no props, own or of a base, takes `{} | null | undefined`: a handle then
 * spawns with `spawn()` or `spawn(undefined, place)`, and a lone place does not type-check.
 *
 * @param entries - Bare components, slots, or prefabs.
 * @param options - `name`: names the prefab in error messages. `init(props, set)`: writes the spawn props into the rows of each spawn (actor, `usePrefab`, `placePrefab`), before the entity exists.
 * @throws {GwenError} code `CORE:INVALID_COMPONENT_TYPE` when an entry is not a component, a `{ def, defaults }` slot, or a prefab.
 *
 * @example
 * ```typescript
 * export const EnemyPrefab = definePrefab(
 *   [Position, { def: Health, defaults: { hp: 100 } }],
 *   { init: (props: { x: number; hp: number }, set) => {
 *     set(Position, { x: props.x });
 *     set(Health, { hp: props.hp });
 *   } },
 * )
 * ```
 */
/* @__NO_SIDE_EFFECTS__ */
export function definePrefab<
  const In extends readonly unknown[],
  Props = BaseProps<In>,
  O extends NoOtherKeys<O> = object,
>(
  entries: In & EntriesInput<In>,
  options?: O & PrefabOptions<Props, Resolved<In>[number]> & BasePropsCheck<Props, BaseProps<In>>,
): PrefabDefinition<Resolved<In>, SpawnProps<Props, HasInit<O, In>>> {
  const name = options?.name ?? ANONYMOUS;
  const build: Build = { steps: [], slots: [], indexByName: new Map(), expanded: new Set() };
  const sources: PrefabSource[] = [];

  for (let index = 0; index < entries.length; index += 1) {
    const entry: unknown = entries[index];
    if (typeof entry === "object" && entry !== null) {
      if (isPrefabValue(entry)) {
        sources.push(entry);
        expandPrefab(build, entry);
        addSteps(build, entry);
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
    invalidEntry(index, name);
  }

  const base = {
    __prefabName__: name,
    components: build.slots as PrefabEntries<Resolved<In>>, // boundary: the built list is a plain array; PrefabEntries<E> is the mapped tuple of the same slots
  };
  const own: InitStep | undefined = options?.init;
  if (PREFAB_INIT && own !== undefined) build.steps.push(own);
  const init = composeSteps(build.steps);
  const built = Object.freeze(init === undefined ? base : { ...base, init });
  sourcesOf.set(built, sources);
  stepsOf.set(built, build.steps);
  return built;
}
