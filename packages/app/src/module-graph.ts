/** @file The modules of a project with the ones they bring (Node.js only). No `setup` runs here. */

import { inspect, isDeepStrictEqual } from "node:util";
import {
  isGwenModuleBare,
  isGwenModuleCall,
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
      const child = nodes.get(name) ?? { entry: { name, mod }, path, requests: [], children: [] };
      nodes.set(name, child);
      const game = child.requests.findIndex((request) => request.by === undefined);
      const at = game < 0 ? child.requests.length : game;
      child.requests.splice(at, 0, { by, path, options, changes });
      node.children.push(name);
    }
  }
  return nodes;
}

function over(under: Readonly<Record<string, unknown>>, requests: readonly Request[]) {
  return requests.reduce((all, request) => mergeLayers(all, request.options), under);
}

/** The modules `modules()` of `node` gives, by slot. Each one it cannot give is an issue. */
async function slotsOf(node: Node, issues: GwenConfigIssue[]): Promise<Slots> {
  const { mod } = node.entry;
  const owner = mod.meta.name;
  const refuse = (path: string, expected: string, received: string): Slots => {
    issues.push({ path, expected, received, owner });
    return [];
  };
  let given: unknown;
  try {
    given = await mod.modules?.(mergeLayers({ ...mod.defaults }, over({}, node.requests)));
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
function requestIssues(node: Node, section: unknown): GwenConfigIssue[] {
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
  const game = over(isPlainRecord(section) ? section : {}, asked);
  for (const [at, first] of brought.entries()) {
    for (const second of brought.slice(at + 1)) {
      // What the game sets is the same on both sides.
      const sides = [mergeLayers(first.options, game), mergeLayers(second.options, game)];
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
function entryOf(node: Node): LoadedModule {
  const brought = node.requests.find((request) => request.by !== undefined);
  if (brought === undefined) return node.entry;
  const path = node.entry.index === undefined ? brought.path : node.path;
  return { ...node.entry, options: over({}, node.requests), path };
}

/** Every module once, each one after the modules it brings. */
function flatten(roots: readonly LoadedModule[], nodes: ReadonlyMap<string, Node>) {
  const placed = new Set<Node>();
  const loaded: LoadedModule[] = [];
  const place = (name: string): void => {
    const node = nodes.get(name);
    if (node === undefined || placed.has(node)) return;
    placed.add(node);
    node.children.forEach(place);
    loaded.push(entryOf(node));
  };
  for (const root of roots) place(root.mod.meta.name);
  // A listed entry that repeats a name comes last: `prepareModules` refuses it.
  return [...loaded, ...roots.filter((root) => nodes.get(root.mod.meta.name)?.entry !== root)];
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
    const issues: GwenConfigIssue[] = [];
    const next = new Map<string, Slots>();
    for (const [name, node] of nodes) {
      if (node.entry.mod.modules !== undefined) next.set(name, await slotsOf(node, issues));
    }
    const moved = [...next.keys()].find((name) => text(next.get(name)) !== text(slots.get(name)));
    if (moved === undefined) {
      const record = recordOf(config);
      for (const [name, node] of nodes) {
        const key = node.entry.mod.meta.configKey;
        const reads = key !== undefined && defaults.some((each) => each.name === name);
        issues.push(...requestIssues(node, reads ? record[key] : undefined));
      }
      return { loaded: flatten(roots, nodes), issues };
    }
    if (read === READS) {
      const expected = "`modules()` that gives the same modules for the same options";
      const received = `"${moved}" still changes them after ${READS} reads`;
      return refused(nodes.get(moved)?.path ?? "modules", expected, received, moved);
    }
    slots = next;
  }
}
