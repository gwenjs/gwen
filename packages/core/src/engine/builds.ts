/**
 * @file Dev only: which saved files a `use()` runs under, and how often each was saved on an
 * engine. Call it from `__GWEN_DEV__` branches only.
 *
 * @module
 */

import { unwrapEngine } from "./engine-local.js";
import type { GwenPlugin } from "./engine-types.js";

/** What a `use()` runs under. */
export interface Build {
  /** `scene:`, `zone:` and `plugin:` names. None: a `use()` of the game, that no save replaces. */
  readonly keys: readonly string[];
  /** The actor plugins the factory of the scene asked for. */
  readonly uses?: readonly GwenPlugin[] | undefined;
  /** True when a save replaced the code that runs: it asks for what it was saved from. */
  readonly replaced?: boolean;
}

/** The builds that asked for one definition: by their files, each with its saves then. */
export type Builds = Map<string, readonly (readonly [key: string, saves: number])[]>;

const NONE: Build = { keys: [] };
let current: Build = NONE;
const setups = /* @__PURE__ */ new WeakMap<object, Build>();
const saves = /* @__PURE__ */ new WeakMap<object, Map<string, number>>();
/** The engines whose saves dev no longer sees. */
const blind = /* @__PURE__ */ new WeakSet<object>();

/** Run `fn` as a build of the saved files `keys`, inside the build that runs. */
export function inBuild<T>(
  keys: readonly string[],
  fn: () => T,
  uses?: readonly GwenPlugin[],
  replaced = false,
): T {
  const outer = current;
  current = {
    keys: [...outer.keys, ...keys],
    uses: uses ?? outer.uses,
    replaced: replaced || outer.replaced === true,
  };
  try {
    return fn();
  } finally {
    current = outer;
  }
}

/** A `use()` on `setupEngine`, the object a plugin `setup` got, keeps its build after an `await`. */
export function bindBuild(setupEngine: object): void {
  setups.set(setupEngine, current);
}

/** The build of a `use()` on `engine`. */
export function buildOf(engine: object): Build {
  return current === NONE ? (setups.get(engine) ?? NONE) : current;
}

/** How many times the file of `key` was saved for `engine`. */
export function savesOf(engine: object, key: string): number {
  return saves.get(unwrapEngine(engine))?.get(key) ?? 0;
}

/** The file of `key` is saved: what `engine` built from it until now is replaced. */
export function saveBuild(engine: object, key: string): void {
  const real = unwrapEngine(engine);
  const counts = saves.get(real) ?? new Map<string, number>();
  saves.set(real, counts.set(key, savesOf(real, key) + 1));
}

/** Record in `builds` the build of the files `keys`, with their saves now. */
export function recordBuild(engine: object, builds: Builds, keys: readonly string[]): void {
  builds.set(
    keys.join("\n"),
    keys.map((key) => [key, savesOf(engine, key)] as const),
  );
}

/** The files of each build of `builds` that had none of them saved since it was recorded. */
export function unsavedBuilds(engine: object, builds: Builds): string[][] {
  return [...builds.values()]
    .filter((files) => files.every(([key, saves]) => savesOf(engine, key) === saves))
    .map((files) => files.map(([key]) => key));
}

/** True while a build of `builds` has no file saved since it was recorded. */
export function hasUnsaved(engine: object, builds: Builds): boolean {
  return unsavedBuilds(engine, builds).length > 0;
}

/** How many saves `engine` recorded, all files together. */
export function savesSeen(engine: object): number {
  let total = 0;
  for (const count of saves.get(unwrapEngine(engine))?.values() ?? []) total += count;
  return total;
}

/** True when a save may have happened since `engine` had recorded `seen` saves. */
export function savedSince(engine: object, seen: number): boolean {
  return savesLost(engine) || savesSeen(engine) > seen;
}

/** True when `engine` records no save any more. */
export function savesLost(engine: object): boolean {
  return blind.has(unwrapEngine(engine));
}

/** No save is recorded on `engine` from now on: a lean scene is never built again. */
export function loseSaves(engine: object): void {
  blind.add(unwrapEngine(engine));
}
