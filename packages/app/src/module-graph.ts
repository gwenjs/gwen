/** @file The modules of a project with the ones they bring (Node.js only). No `setup` runs here. */

import { inspect, isDeepStrictEqual } from "node:util";
import {
  isGwenModuleBare,
  isGwenModuleCall,
  type AnyGwenModule,
  type GwenModuleBare,
  type GwenModuleCall,
} from "@gwenjs/kit/module";
import { formatReceived, type GwenConfigIssue } from "@gwenjs/schema";
import type { ResolvedGwenConfig } from "./config";
import { causeText } from "./error-codes";
import { isPlainRecord, mergeLayers, recordOf } from "./merge";
import { readEntry } from "./module-entry-value";
import type { LoadedModule } from "./module-prepare";

/** One place that asks for a module: the game, or a slot of another module. */
interface Request {
  /** `meta.name` of the module that brings it. Absent when the game asks. */
  readonly by?: string;
  /** Where the request is written, as the game would write it. */
  readonly path: string;
  readonly options: Readonly<Record<string, unknown>>;
  /** The key `modules` of the call: changes to the slots of the asked module. */
  readonly changes: Readonly<Record<string, unknown>>;
}

interface Node {
  readonly entry: LoadedModule;
  readonly path: string;
  /** The requests of the modules, then the one of the game. */
  readonly requests: Request[];
  /** `meta.name` of the modules this one brings, in slot order. */
  readonly children: string[];
  /** `meta.name` of the first module that brings it, absent for a listed or local module. */
  readonly broughtBy?: string;
}

/** The modules each module brings, directly or not. */
type Reach = ReadonlyMap<string, ReadonlySet<string>>;

/** One module of the project, as `GwenApp.modules` lists it. */
export interface InstalledModule {
  readonly name: string;
  readonly options: Readonly<Record<string, unknown>>;
  /** The first module that brings it. Absent when the game lists it, and for a local module. */
  readonly broughtBy?: string;
}

/** What `modules()` of a module gave: each slot that holds a module. */
type Slots = readonly (readonly [string, GwenModuleCall | GwenModuleBare])[];

/** A `modules()` that still changes after this many reads is not pure. */
const READS = 64;
const UNCUT = { depth: null, maxArrayLength: null, maxStringLength: null, getters: true };
const LATER = "list the module in `modules` with its options; slot changes come with #2060";

/** The nodes reached from `roots` through the slots of the last read. */
function walk(roots: readonly LoadedModule[], slots: ReadonlyMap<string, Slots>) {
  const nodes = new Map<string, Node>();
  for (const entry of roots) {
    const name = entry.mod.meta.name;
    if (nodes.has(name)) continue;
    const path = entry.index === undefined ? entry.name : `modules.${entry.index}`;
    const game = { path, options: entry.options ?? {}, changes: entry.changes ?? {} };
    nodes.set(name, { entry, path, requests: [game], children: [] });
  }
  // A map is read in the order of its insertions: the modules added here are read too.
  for (const [by, node] of nodes) {
    for (const [slot, value] of slots.get(by) ?? []) {
      const { mod, options, changes } = readEntry(value);
      const name = mod.meta.name;
      const path = `${node.path}.modules.${slot}`;
      const added = { entry: { name, mod }, path, requests: [], children: [], broughtBy: by };
      const child: Node = nodes.get(name) ?? added;
      nodes.set(name, child);
      const game = child.requests.findIndex((request) => request.by === undefined);
      const at = game < 0 ? child.requests.length : game;
      child.requests.splice(at, 0, { by, path, options, changes });
      node.children.push(name);
    }
  }
  return nodes;
}

/** `under` with the options of `requests`: a module wins over the ones it brings, the game over all. */
function over(
  under: Readonly<Record<string, unknown>>,
  requests: readonly Request[],
  order: readonly string[],
) {
  const rank = ({ by }: Request) => (by === undefined ? order.length : order.indexOf(by));
  return [...requests]
    .sort((a, b) => rank(a) - rank(b))
    .reduce((all, request) => mergeLayers(all, request.options), under);
}

/** The names of the modules, each one after the modules it brings. */
function orderOf(nodes: ReadonlyMap<string, Node>): string[] {
  const placed = new Set<string>();
  const place = (name: string): void => {
    if (placed.has(name)) return;
    nodes.get(name)?.children.forEach(place);
    placed.add(name);
  };
  for (const name of nodes.keys()) place(name);
  return [...placed];
}

function reachOf(order: readonly string[], nodes: ReadonlyMap<string, Node>): Reach {
  const reach = new Map<string, ReadonlySet<string>>();
  for (const name of order) {
    const children = nodes.get(name)?.children ?? [];
    reach.set(name, new Set(children.flatMap((child) => [child, ...(reach.get(child) ?? [])])));
  }
  return reach;
}

/** The writer of `a` brings the one of `b`. The game is above every module. */
function above(a: Request, b: Request, reach: Reach): boolean {
  if (b.by === undefined) return false;
  return a.by === undefined || (reach.get(a.by)?.has(b.by) ?? false);
}

/** The modules `modules()` of `node` gives, by slot. Each one it cannot give is an issue. */
async function slotsOf(
  node: Node,
  order: readonly string[],
  issues: GwenConfigIssue[],
): Promise<Slots> {
  const { mod } = node.entry;
  const owner = mod.meta.name;
  const refuse = (path: string, expected: string, received: string): Slots => {
    issues.push({ path, expected, received, owner });
    return [];
  };
  let given: unknown;
  try {
    given = await mod.modules?.(mergeLayers({ ...mod.defaults }, over({}, node.requests, order)));
  } catch (cause) {
    const received = `modules() of "${owner}" threw: ${causeText(cause)}`;
    return refuse(node.path, "`modules()` that gives its modules", received);
  }
  if (!isPlainRecord(given)) {
    return refuse(node.path, "`modules()` that gives a record of slots", formatReceived(given));
  }
  const slots: [string, GwenModuleCall | GwenModuleBare][] = [];
  for (const [slot, value] of Object.entries(given)) {
    if (value === false || value === undefined) continue;
    const path = `${node.path}.modules.${slot}`;
    if (isGwenModuleCall(value) || isGwenModuleBare(value)) slots.push([slot, value]);
    else if (isPlainRecord(value) && value["kind"] === "gwen:optional-slot") {
      refuse(path, LATER, "an optional slot");
    } else refuse(path, "a module, called or bare, false or undefined", formatReceived(value));
  }
  return slots;
}

/** A chain of modules that ends where it starts, `undefined` when there is none. */
function cycleOf(nodes: ReadonlyMap<string, Node>): string[] | undefined {
  const clear = new Set<string>();
  const visit = (name: string, chain: readonly string[]): string[] | undefined => {
    const at = chain.indexOf(name);
    if (at >= 0) return [...chain.slice(at), name];
    if (clear.has(name)) return undefined;
    for (const child of nodes.get(name)?.children ?? []) {
      const found = visit(child, [...chain, name]);
      if (found !== undefined) return found;
    }
    clear.add(name);
    return undefined;
  };
  for (const name of nodes.keys()) {
    const found = visit(name, []);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The paths where `a` and `b` give two values. Records are compared key by key. */
function* differences(
  a: unknown,
  b: unknown,
  path: string,
  seen: Set<unknown> = new Set(),
): Generator<[string, unknown, unknown]> {
  if (!isPlainRecord(a) || !isPlainRecord(b)) {
    if (a !== undefined && b !== undefined && !isDeepStrictEqual(a, b)) yield [path, a, b];
    return;
  }
  if (seen.has(a)) return;
  seen.add(a);
  for (const key of Object.keys(a)) {
    if (Object.hasOwn(b, key)) yield* differences(a[key], b[key], `${path}.${key}`, seen);
  }
  seen.delete(a);
}

/** What the requests of `node` ask and the build refuses. `section` is the one the game wrote. */
function requestIssues(
  node: Node,
  section: unknown,
  order: readonly string[],
  reach: Reach,
): GwenConfigIssue[] {
  const owner = node.entry.mod.meta.name;
  const issues: GwenConfigIssue[] = node.requests.flatMap((request) =>
    Object.entries(request.changes)
      .filter(([, change]) => change !== undefined)
      .map(([slot, change]) => {
        const path = `${request.path}.modules.${slot}`;
        return { path, expected: LATER, received: formatReceived(change), owner };
      }),
  );
  const brought = node.requests.filter((request) => request.by !== undefined);
  const asked = node.requests.filter((request) => request.by === undefined);
  const under = isPlainRecord(section) ? section : {};
  for (const [at, first] of brought.entries()) {
    for (const second of brought.slice(at + 1)) {
      if (above(first, second, reach) || above(second, first, reach)) continue;
      // What the game and a module above both set is the same on both sides.
      const higher = brought.filter(
        (each) => above(each, first, reach) && above(each, second, reach),
      );
      const high = over(under, [...higher, ...asked], order);
      const sides = [mergeLayers(first.options, high), mergeLayers(second.options, high)];
      for (const [path, a, b] of differences(sides[0], sides[1], second.path)) {
        issues.push({
          path,
          expected: "one value: list the module in `modules` with that option",
          received: `${formatReceived(a)} from "${first.by}", ${formatReceived(b)} from "${second.by}"`,
          owner: second.by ?? owner,
        });
      }
    }
  }
  return issues;
}

/** A module that is brought takes the options of its requests, at a path the game can write. */
function entryOf(node: Node, order: readonly string[]): LoadedModule {
  const brought = node.requests.find((request) => request.by !== undefined);
  if (brought === undefined) return node.entry;
  const path = node.entry.index === undefined ? brought.path : node.path;
  const options = over({}, node.requests, order);
  return { ...node.entry, options, path, broughtBy: node.broughtBy };
}

/** Every module once, each one after the modules it brings. */
function flatten(
  roots: readonly LoadedModule[],
  nodes: ReadonlyMap<string, Node>,
  order: readonly string[],
) {
  const loaded = order.flatMap((name) => {
    const node = nodes.get(name);
    return node === undefined ? [] : [entryOf(node, order)];
  });
  // A listed entry that repeats a name comes last: `prepareModules` refuses it.
  return [...loaded, ...roots.filter((root) => nodes.get(root.mod.meta.name)?.entry !== root)];
}

/** Each module of `loaded` once, in setup order, with the options its `setup` gets. */
export function installedModules(
  loaded: readonly LoadedModule[],
  runs: readonly { mod: AnyGwenModule; options: Record<string, unknown> }[],
): InstalledModule[] {
  return runs.flatMap(({ mod, options }) => {
    const name = mod.meta.name;
    const entry = loaded.find((each) => each.mod.meta.name === name);
    if (entry === undefined) return [];
    const { broughtBy } = entry;
    return [{ name, options, ...(broughtBy === undefined ? {} : { broughtBy }) }];
  });
}

/** `roots` with the modules they bring. With a cycle or an impure `modules()`, `roots` alone. */
export async function resolveModuleGraph(
  roots: readonly LoadedModule[],
  defaults: readonly LoadedModule[],
  config: ResolvedGwenConfig,
): Promise<{ loaded: LoadedModule[]; issues: GwenConfigIssue[] }> {
  const refused = (path: string, expected: string, received: string, owner: string) => ({
    loaded: [...roots],
    issues: [{ path, expected, received, owner }],
  });
  const text = (slots: Slots | undefined) => inspect(slots, UNCUT);
  let slots = new Map<string, Slots>();
  for (let read = 1; ; read += 1) {
    const nodes = walk(roots, slots);
    const chain = cycleOf(nodes);
    if (chain !== undefined) {
      const [owner = ""] = chain;
      const closing = nodes.get(owner)?.requests.find((request) => request.by === chain.at(-2));
      const received = chain.map((name) => `"${name}"`).join(" brings ");
      const expected = "modules that do not bring each other";
      return refused(closing?.path ?? "modules", expected, received, owner);
    }
    const order = orderOf(nodes);
    const issues: GwenConfigIssue[] = [];
    const next = new Map<string, Slots>();
    for (const [name, node] of nodes) {
      if (node.entry.mod.modules !== undefined) next.set(name, await slotsOf(node, order, issues));
    }
    const moved = [...next.keys()].find((name) => text(next.get(name)) !== text(slots.get(name)));
    if (moved === undefined) {
      const record = recordOf(config);
      const reach = reachOf(order, nodes);
      for (const [name, node] of nodes) {
        const key = node.entry.mod.meta.configKey;
        const reads = key !== undefined && defaults.some((each) => each.name === name);
        issues.push(...requestIssues(node, reads ? record[key] : undefined, order, reach));
      }
      return { loaded: flatten(roots, nodes, order), issues };
    }
    if (read === READS) {
      const expected = "`modules()` that gives the same modules for the same options";
      const received = `"${moved}" still changes them after ${READS} reads`;
      return refused(nodes.get(moved)?.path ?? "modules", expected, received, moved);
    }
    slots = next;
  }
}
