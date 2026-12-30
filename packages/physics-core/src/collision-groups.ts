/**
 * Collision groups: typed tables that say which groups touch.
 */

import { GwenError } from "@gwenjs/schema";
import { PhysicsErrorCodes } from "./errors.generated.js";

/** On each group: the groups its list names, and those of {@link linkGroups}. */
export const listed: unique symbol = /* @__PURE__ */ Symbol("gwen.physicsLinks");

/** Dev only, on each group: what a world knows it by, the same after a hot reload. */
export const devKey: unique symbol = /* @__PURE__ */ Symbol("gwen.physicsDevKey");

/** A membership and a filter are 32 bits wide. */
export const MAX_GROUPS = 32;

/** One group of a {@link defineCollisions} table. Only that function makes one. */
export interface PhysicsGroup {
  readonly name: string;
  readonly [listed]: PhysicsGroup[];
  readonly [devKey]?: { readonly name: string };
}

function invalidGroups(what: string, hint: string | undefined): GwenError {
  return new GwenError(PhysicsErrorCodes.INVALID_COLLISION_GROUPS, what, {
    composable: "defineCollisions",
    hint,
  });
}

/** Dev only: the tables of each run of a file, and one object for each file, call and name. */
const calls = /* @__PURE__ */ new Map<string, number>();
const reloaded = /* @__PURE__ */ new Map<string, { readonly name: string }>();

/** The url of a frame: `at f (url:1:2)` in V8, `f@url:1:2` in Firefox and Safari. */
const FRAME = /(?:\(|@|at (?:async )?)((?:[a-z][a-z-]*:\/\/|\/|[A-Za-z]:\\).*?):\d+:\d+\)?$/;

/** Dev only: the url of the file that made the call of `stack`. `undefined` when it names none. */
function callerUrl(stack = ""): string | undefined {
  return stack
    .split("\n")
    .find((line) => /:\d+:\d+\)?$/.test(line))
    ?.match(FRAME)?.[1];
}

/** Dev only: a url without its query. A hot reload runs a file again under another one. */
const withoutQuery = (url: string): string => url.replace(/\?.*$/, "");

/** Dev only: the file that calls `defineCollisions` and the rank of the call in this run of it. */
function callSite(stack?: string): string | undefined {
  const url = callerUrl(stack);
  if (url === undefined) return undefined;
  const rank = calls.get(url) ?? 0;
  calls.set(url, rank + 1);
  return `${withoutQuery(url)}#${rank}`;
}

/** Dev only: by list and group, the files whose `linkGroups` calls keep the group in the list. */
const linkedBy = /* @__PURE__ */ new Map<PhysicsGroup[], Map<PhysicsGroup, Set<string>>>();

/**
 * Dev only: `file` calls `linkGroups` to put `to` in `list`, read before the call writes it. An
 * entry of a table never gets a record. An unknown file keeps the entry.
 */
function remember(list: PhysicsGroup[], to: PhysicsGroup, file: string | undefined): void {
  const entries = linkedBy.get(list);
  if (list.includes(to)) {
    if (file === undefined) entries?.delete(to);
    else entries?.get(to)?.add(file);
  } else if (file !== undefined) {
    linkedBy.set(list, (entries ?? new Map<PhysicsGroup, Set<string>>()).set(to, new Set([file])));
  }
}

/** Dev only: `url` runs again. The links no other file keeps leave: its calls make its own again. */
function unlink(url: string): void {
  for (const [list, entries] of linkedBy) {
    for (const [group, files] of entries) {
      files.delete(withoutQuery(url));
      if (files.size > 0) continue;
      entries.delete(group);
      list.splice(list.indexOf(group), 1);
    }
    // A list with no record left is not kept: its table may be gone with a hot reload.
    if (entries.size === 0) linkedBy.delete(list);
  }
}

/** Dev only: the {@link devKey} of the group `name` of the call at `site`. */
function reloadKey(site: string | undefined, name: string) {
  if (site === undefined) return undefined;
  const key = reloaded.get(`${site}:${name}`) ?? { name };
  reloaded.set(`${site}:${name}`, key);
  return { [devKey]: key };
}

/**
 * Makes a table of groups. Each key is a group, its list names the groups it touches: keys of the
 * table, or groups of another one. One side of a link is enough. A group touches itself only when
 * it lists itself. A link is not membership. A collider with no group meets every group.
 * A world holds 32 groups, of any tables.
 *
 * @throws {GwenError} `PHYSICS:INVALID_COLLISION_GROUPS` for more than 32 groups, or for a listed
 * value that is neither a key of the table nor a group.
 *
 * @example
 * ```ts
 * const Kit = defineCollisions({ ground: [] });
 * export const Groups = defineCollisions({ crate: [Kit.ground, "crate"] });
 * ```
 */
export function defineCollisions<
  const T extends Readonly<Record<string, readonly (string | PhysicsGroup)[]>>,
>(
  table: T & { readonly [K in keyof T]: readonly ((keyof T & string) | PhysicsGroup)[] },
): { readonly [K in keyof T]: PhysicsGroup };
/* @__NO_SIDE_EFFECTS__ */
export function defineCollisions(
  table: Readonly<Record<string, readonly (string | PhysicsGroup)[]>>,
): Readonly<Record<string, PhysicsGroup>> {
  // The frames down to this function are left out: the first one is its caller.
  const trace: { stack?: string } = {};
  if (__GWEN_DEV__) Error.captureStackTrace?.(trace, defineCollisions);
  const site = __GWEN_DEV__ ? callSite(trace.stack) : undefined;
  const groups = Object.entries(table).map(([name, links]) => ({
    name,
    links,
    linked: new Array<PhysicsGroup>(),
  }));
  if (groups.length > MAX_GROUPS) {
    throw invalidGroups(
      `The table has ${groups.length} groups, the maximum is ${MAX_GROUPS}.`,
      __GWEN_DEV__ ? "Merge the groups that touch the same groups." : undefined,
    );
  }
  const names = new Set(groups.map(({ name }) => name));
  for (const group of groups) {
    for (const link of group.links) {
      // A group of another table.
      if (typeof link === "object" && link !== null && listed in link) continue;
      if (!names.has(link)) {
        const known = groups.map(({ name }) => `"${name}"`).join(", ");
        throw invalidGroups(
          `Group "${group.name}" lists "${link}", which is not a group. Known groups: ${known}.`,
          __GWEN_DEV__ ? `Add "${link}" as a key of the table, or fix the name.` : undefined,
        );
      }
    }
  }
  const made = new Map(
    groups.map(({ name, linked }): [string, PhysicsGroup] => {
      const group: PhysicsGroup = {
        name,
        [listed]: linked,
        ...(__GWEN_DEV__ ? reloadKey(site, name) : undefined),
      };
      return [name, Object.freeze(group)];
    }),
  );
  // Filled once every group is made: a list can name a later key.
  for (const { links, linked } of groups) {
    linked.push(...links.flatMap((to) => (typeof to === "string" ? (made.get(to) ?? []) : to)));
  }
  return Object.fromEntries(made);
}

/**
 * Links two groups, of any tables, so that they touch: for two groups of tables the game does not
 * own, in 2D and 3D.
 *
 * Call it at the top of a file, before the bodies are made: a collider made before the call keeps
 * what it had, until `setGroup` with the same group. A link is not membership. A second call with
 * the same pair adds nothing, and `linkGroups(a, a)` makes a group touch itself.
 *
 * In dev, with the module of physics2d or physics3d, a call removed from its file takes its
 * link with it at the hot reload. A collider already made keeps what it had.
 *
 * @throws {GwenError} `PHYSICS:INVALID_COLLISION_GROUPS` for a value that is not a group. Nothing
 * is linked.
 *
 * @example
 * ```ts
 * linkGroups(Heroes.hero, Foes.enemy);
 * ```
 */
export function linkGroups(a: PhysicsGroup, b: PhysicsGroup): void {
  // Plain JS can give anything. Both are read before either is written.
  const given: unknown[] = [a, b];
  for (const value of given) {
    if (typeof value === "object" && value !== null && listed in value) continue;
    const object = typeof value === "object" && value !== null;
    const text = typeof value === "string" ? `"${value}"` : object ? "an object" : String(value);
    throw new GwenError(
      PhysicsErrorCodes.INVALID_COLLISION_GROUPS,
      `linkGroups got ${text}, which is not a group.`,
      {
        composable: "linkGroups",
        hint: __GWEN_DEV__ ? "Use a group of `defineCollisions`." : undefined,
      },
    );
  }
  if (__GWEN_DEV__) {
    const trace: { stack?: string } = {};
    Error.captureStackTrace?.(trace, linkGroups);
    const url = callerUrl(trace.stack);
    const file = url === undefined ? undefined : withoutQuery(url);
    remember(a[listed], b, file);
    remember(b[listed], a, file);
    // The Vite plugin of a dimension calls it at the top of a file that held `linkGroups`.
    Object.assign(globalThis, { [Symbol.for("gwen.physicsUnlink")]: unlink });
  }
  if (!a[listed].includes(b)) a[listed].push(b);
  if (!b[listed].includes(a)) b[listed].push(a);
}
