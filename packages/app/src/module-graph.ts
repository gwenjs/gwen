/** @file The modules of a project with the ones they bring (Node.js only). No `setup` runs here. */

import { inspect, isDeepStrictEqual } from "node:util";
import type { AnyGwenModule } from "@gwenjs/kit/module";
import { formatReceived, type GwenConfigIssue, type GwenOptionalSlot } from "@gwenjs/schema";
import type { ResolvedGwenConfig } from "./config";
import { causeText } from "./error-codes";
import { isPlainRecord, mergeLayers, recordOf } from "./merge";
import {
  byEntry,
  codeName,
  codeRecord,
  replacedLists,
  type ReplacedList,
} from "./module-conflicts";
import { isModuleEntryValue, readEntry } from "./module-entry-value";
import { loadSlot } from "./module-load";
import type { LoadedModule } from "./module-prepare";
import { changedSlot, writesOf, type Above, type Request, type Slot } from "./module-slots";
import {
  bringsOf,
  sourcesOf,
  type Authors,
  type OptionSource,
  type Writer,
} from "./module-sources";
import type { PackageGate, RefusedSlot } from "./package-gate";
import { readSlotIssue, type Bringers, type SlotPackage } from "./package-issues";

interface Node {
  readonly entry: LoadedModule;
  readonly path: string;
  /** The requests of the modules, then the ones of the game. */
  readonly requests: Request[];
  /** The requests a call of this module by the game replaced. */
  readonly replaced: Request[];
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
  /** The slots that hold a module, in order. `at`: `modules.0.modules.<slot>`. */
  readonly brings: readonly {
    readonly slot: string;
    readonly module: string;
    readonly at: string;
  }[];
  /** One entry for each final value of `options`. */
  readonly sources: readonly OptionSource[];
}

/** `off`: turned off, `offBy` says who did. `missing`: its package keeps it empty. `on`: else. */
type SlotState =
  | { readonly state: "on" | "missing" }
  | { readonly state: "off"; readonly offBy: Writer };

/** One slot made by `optionalModule` that names its package. */
export type InspectedSlot = {
  readonly at: string;
  readonly package: string;
  readonly askedBy: string;
} & SlotState;

/** For a slot or a local file that does not load. `slots` are the ones with a wrong package. */
export type LoadFailure = (
  error: unknown,
  slots: readonly RefusedSlot[],
  at: { readonly path: string; readonly owner: string },
) => undefined;

/** The value of a `load` that threw, in a reading that goes on: the slot stays empty. */
const FAILED = Symbol("a load that threw");

/** The modules of a project once every `modules()` gives the same ones, and what to refuse. */
interface Graph {
  readonly loaded: LoadedModule[];
  readonly issues: GwenConfigIssue[];
  readonly replaced: ReplacedList[];
  /** By `meta.name`. */
  readonly authors: ReadonlyMap<string, Authors>;
  readonly above: Above;
  /** The optional slots on at the last read that their package keeps empty. */
  readonly refused: readonly RefusedSlot[];
  readonly optional: readonly InspectedSlot[];
}

/** The optional slots of one build. */
interface Loads {
  /** By owner and slot: the last call of `load`, and the options of the owner then, as text. */
  readonly given: Map<string, { owner: string; options: string; value: unknown; calls: number }>;
  /** The calls of `load` the last read asks for. */
  due: ((wrong: readonly RefusedSlot[]) => Promise<void>)[];
  readonly failed: LoadFailure;
  /** `meta.name` of the modules that a call of `load` replaced by another one. */
  readonly replaced: string[];
  /** The folder of the game, where the packages of the slots are looked for. */
  readonly root: string;
  /** The modules of the current read, and its slots that their package keeps empty. */
  bringers: Bringers;
  refused: (SlotPackage & { readonly path: string })[];
  optional: InspectedSlot[];
}

/** A `modules()` that still changes after this many reads is not pure. */
const READS = 64;
const UNCUT = { depth: null, maxArrayLength: null, maxStringLength: null, getters: true };

/** The nodes reached from `roots` through the slots of the last read. */
function walk(roots: readonly LoadedModule[], slots: ReadonlyMap<string, readonly Slot[]>) {
  const nodes = new Map<string, Node>();
  for (const entry of roots) {
    const name = entry.mod.meta.name;
    if (nodes.has(name)) continue;
    const path = entry.index === undefined ? entry.name : `modules.${entry.index}`;
    const game = { path, options: entry.options ?? {}, changes: entry.changes };
    nodes.set(name, { entry, path, requests: [game], replaced: [], children: [] });
  }
  // A map is read in the order of its insertions: the modules added here are read too.
  for (const [by, node] of nodes) {
    for (const { path, mod, requests, replaced = [] } of slots.get(by) ?? []) {
      const name = mod.meta.name;
      const added = { entry: { name, mod }, path, requests: [], replaced: [], children: [] };
      const child: Node = nodes.get(name) ?? { ...added, broughtBy: by };
      nodes.set(name, child);
      child.replaced.push(...replaced);
      for (const request of requests) {
        const game = child.requests.findIndex((each) => each.by === undefined);
        const at = request.by === undefined || game < 0 ? child.requests.length : game;
        child.requests.splice(at, 0, request);
      }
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

/** The names of the modules, each one after the modules it brings. A cycle is cut, not followed. */
function orderOf(nodes: ReadonlyMap<string, Node>): string[] {
  const seen = new Set<string>();
  const placed = new Set<string>();
  const place = (name: string): void => {
    if (seen.has(name)) return;
    seen.add(name);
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

/** The module of what `load` gave, `undefined` when it gave none. */
function moduleOf(value: unknown): AnyGwenModule | undefined {
  return isModuleEntryValue(value) ? readEntry(value).mod : undefined;
}

/** Forgets what the replaced modules and the ones below them loaded. True when one was replaced. */
function forgetReplaced(loads: Loads, reach: Reach): boolean {
  const names = loads.replaced.splice(0);
  const under = new Set(names.flatMap((name) => [name, ...(reach.get(name) ?? [])]));
  for (const [key, { owner }] of loads.given) if (under.has(owner)) loads.given.delete(key);
  return under.size > 0;
}

function isOptionalSlot(value: unknown): value is GwenOptionalSlot {
  return (
    isPlainRecord(value) &&
    value["kind"] === "gwen:optional-slot" &&
    typeof value["load"] === "function"
  );
}

/**
 * The module of an optional slot: what `load` gave it last. A call is due when the slot has none,
 * or when the options of its owner changed since. Until then the module stays in the graph. A slot
 * whose package is absent or wrong stays empty, and `load` does not run.
 */
function loadedEntry(
  slot: GwenOptionalSlot,
  at: { readonly owner: string; readonly name: string; readonly path: string },
  options: string,
  loads: Loads,
  issues: GwenConfigIssue[],
  missing: () => void,
) {
  const { owner, path } = at;
  return () => {
    // A slot built before `package` names none.
    const found =
      typeof slot.package === "string"
        ? readSlotIssue(loads.root, loads.bringers, owner, slot.package)
        : undefined;
    if (found !== undefined) {
      missing();
      // A required peer has no slot: `checkBrought` reports it.
      if (found.issue.optional) {
        loads.refused.push({ issue: { ...found.issue, at: path }, add: found.add, path });
      }
      return undefined;
    }
    const key = JSON.stringify([owner, at.name]);
    const held = loads.given.get(key);
    const calls = held?.calls ?? 0;
    if (held?.options !== options && calls < READS) {
      loads.due.push(async (wrong) => {
        const value = await loadSlot(slot, path, owner).catch((error: unknown) => {
          loads.failed(error, wrong, { path, owner });
          return FAILED;
        });
        const before = moduleOf(held?.value);
        if (before !== undefined && moduleOf(value) !== before) {
          loads.replaced.push(before.meta.name);
        }
        loads.given.set(key, { owner, options, value, calls: calls + 1 });
      });
    } else if (held?.options !== options) {
      const expected = `options of "${owner}" that stop changing`;
      issues.push({ path, expected, received: `others after ${READS} calls of \`load\``, owner });
    }
    if (held === undefined || held.value === FAILED) return undefined;
    if (isModuleEntryValue(held.value)) return held.value;
    const expected = "`load` that gives a module, called or bare";
    issues.push({ path, expected, received: formatReceived(held.value), owner });
    return undefined;
  };
}

/** The modules `modules()` of `node` gives, by slot. Each one it cannot give is an issue. */
async function slotsOf(
  node: Node,
  order: readonly string[],
  reach: Reach,
  loads: Loads,
  issues: GwenConfigIssue[],
): Promise<readonly Slot[]> {
  const { mod } = node.entry;
  const owner = mod.meta.name;
  const refuse = (path: string, expected: string, received: string): Slot[] => {
    issues.push({ path, expected, received, owner });
    return [];
  };
  let given: unknown = {};
  let asked = "";
  try {
    if (mod.modules !== undefined) {
      const options = mergeLayers({ ...mod.defaults }, over({}, node.requests, order));
      asked = inspect(options, UNCUT);
      given = await mod.modules(options);
    }
  } catch (cause) {
    const received = `modules() of "${owner}" threw: ${causeText(cause)}`;
    return refuse(node.path, "`modules()` that gives its modules", received);
  }
  if (!isPlainRecord(given)) {
    return refuse(node.path, "`modules()` that gives a record of slots", formatReceived(given));
  }
  const slots: Slot[] = [];
  const written = writesOf(owner, node.requests, Object.keys(given), issues);
  const higher = (a: Request, b: Request) => above(a, b, reach);
  for (const [slot, value] of Object.entries(given)) {
    const path = `${node.path}.modules.${slot}`;
    const lazy = isOptionalSlot(value) ? value : undefined;
    const held = isModuleEntryValue(value) ? value : undefined;
    if (lazy === undefined && held === undefined && value !== false && value !== undefined) {
      refuse(path, "a module, called or bare, false or undefined", formatReceived(value));
      continue;
    }
    let state: SlotState = { state: "on" };
    const missing = () => {
      state = { state: "missing" };
    };
    const entry =
      lazy === undefined
        ? () => held
        : loadedEntry(lazy, { owner, name: slot, path }, asked, loads, issues, missing);
    const writes = written.filter((write) => write.slot === slot);
    const off = (offBy: Writer) => {
      state = { state: "off", offBy };
    };
    const from = { optional: lazy !== undefined, entry, off };
    slots.push(...changedSlot(owner, path, from, writes, higher, issues));
    if (typeof lazy?.package === "string") {
      loads.optional.push({ at: path, package: lazy.package, askedBy: owner, ...state });
    }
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

/** `platformer({ modules: { camera: false } })` for the slot at `path`, nested for a kit in a kit. */
function offLine(nodes: ReadonlyMap<string, Node>, path: string): string {
  const [top, ...slots] = path.split(".modules.");
  const root = [...nodes].find(([, node]) => node.path === top)?.[0] ?? "";
  const record = codeRecord(slots.flatMap((slot) => ["modules", slot]));
  // `codeRecord` ends on `...`, where the value goes.
  return `${codeName(root)}(${record.replace(/\.\.\.(?=[ }]*$)/, "false")})`;
}

/** The slots the last read keeps empty, each with the line that turns it off. */
function refusedSlots(nodes: ReadonlyMap<string, Node>, loads: Loads): RefusedSlot[] {
  return loads.refused.map(({ issue, add, path }) => ({ issue, add, off: offLine(nodes, path) }));
}

/** The options where `a` and `b` give two values, by keys. Records are compared key by key. */
function* differences(
  a: unknown,
  b: unknown,
  keys: readonly string[] = [],
  seen: Set<unknown> = new Set(),
): Generator<[readonly string[], unknown, unknown]> {
  if (!isPlainRecord(a) || !isPlainRecord(b)) {
    if (a !== undefined && b !== undefined && !isDeepStrictEqual(a, b)) yield [keys, a, b];
    return;
  }
  if (seen.has(a)) return;
  seen.add(a);
  for (const key of Object.keys(a)) {
    if (Object.hasOwn(b, key)) yield* differences(a[key], b[key], [...keys, key], seen);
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
  const issues: GwenConfigIssue[] = [];
  const brought = node.requests.filter((request) => request.by !== undefined);
  const asked = node.requests.filter((request) => request.by === undefined);
  const under = isPlainRecord(section) ? section : {};
  // A listed module reads no section: the line is then the one of `modules`.
  const key = node.entry.mod.meta.configKey;
  const inSection = section !== undefined && asked.every((each) => each.slotOf !== undefined);
  const settling = (keys: readonly string[]) =>
    inSection
      ? `write \`${key}: ${codeRecord(keys)}\` in the config`
      : `write \`${codeName(owner)}(${codeRecord(keys)})\` in \`modules\``;
  for (const [at, first] of brought.entries()) {
    for (const second of brought.slice(at + 1)) {
      if (above(first, second, reach) || above(second, first, reach)) continue;
      // What the game and a module above both set is the same on both sides.
      const higher = brought.filter(
        (each) => above(each, first, reach) && above(each, second, reach),
      );
      const high = over(under, [...higher, ...asked], order);
      const sides = [mergeLayers(first.options, high), mergeLayers(second.options, high)];
      const from = ({ by, path }: Request) =>
        first.by === second.by ? `from "${by}" at ${path}` : `from "${by}"`;
      for (const [keys, a, b] of differences(sides[0], sides[1])) {
        issues.push({
          path: [second.path, ...keys].join("."),
          expected: `one value: ${settling(keys)}`,
          received: `${formatReceived(a)} ${from(first)}, ${formatReceived(b)} ${from(second)}`,
          owner: second.by ?? owner,
          conflictsWith: first.by ?? owner,
        });
      }
    }
  }
  // The game writes an option once. A value is refused once, at the first slot that differs.
  const listed = (request: Request) => (request.slotOf === undefined ? 1 : 0);
  const sorted = [...asked].sort((a, b) => listed(a) - listed(b) || byEntry(a, b));
  const refused = new Set<string>();
  for (const [at, first] of sorted.entries()) {
    if (first.slotOf === undefined) break;
    for (const other of sorted.slice(at + 1)) {
      for (const [keys, a, b] of differences(first.options, other.options)) {
        const path = [first.path, ...keys].join(".");
        const there = [other.path, ...keys].join(".");
        if (refused.has(there)) continue;
        refused.add(there);
        const received = `${formatReceived(a)} here, ${formatReceived(b)} at ${there}`;
        issues.push({ path, expected: "one value: write the option once", received, owner });
      }
    }
  }
  return issues;
}

/** A module that is brought takes the options of its requests, at a path the game can write. */
function entryOf(node: Node, order: readonly string[]): LoadedModule {
  const brought = node.requests.find((request) => request.slotOf !== undefined);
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
  { authors, above }: Graph,
  runs: readonly { mod: AnyGwenModule; options: Record<string, unknown> }[],
): InstalledModule[] {
  const names = runs.map((run) => run.mod.meta.name);
  return runs.flatMap(({ mod, options }) => {
    const name = mod.meta.name;
    const held = authors.get(name);
    if (held === undefined) return [];
    const { broughtBy, brings } = held;
    const by = broughtBy === undefined ? {} : { broughtBy };
    const sources = sourcesOf(options, held, above, names);
    return [{ name, options, ...by, brings, sources }];
  });
}

/** `roots` with the modules they bring. With a cycle or an impure `modules()`, `roots` alone. */
export async function resolveModuleGraph(
  roots: readonly LoadedModule[],
  defaults: readonly LoadedModule[],
  config: ResolvedGwenConfig,
  packages: Pick<PackageGate, "root"> & { readonly failed: LoadFailure },
): Promise<Graph> {
  const refused = (path: string, expected: string, received: string, owner: string): Graph => ({
    loaded: [...roots],
    issues: [{ path, expected, received, owner }],
    replaced: [],
    authors: new Map(),
    above: () => false,
    refused: [],
    optional: [],
  });
  const text = (slots: readonly Slot[] = []) => inspect(slots, UNCUT);
  let slots = new Map<string, readonly Slot[]>();
  const given: Loads["given"] = new Map();
  const none = { bringers: new Map(), refused: [], optional: [] };
  const { root, failed } = packages;
  const loads: Loads = { given, due: [], replaced: [], root, failed, ...none };
  for (let read = 1; ; ) {
    const nodes = walk(roots, slots);
    const order = orderOf(nodes);
    const reach = reachOf(order, nodes);
    const issues: GwenConfigIssue[] = [];
    const next = new Map<string, readonly Slot[]>();
    loads.due = [];
    loads.bringers = nodes;
    loads.refused = [];
    loads.optional = [];
    for (const [name, node] of nodes) {
      next.set(name, await slotsOf(node, order, reach, loads, issues));
    }
    const moved = [...next.keys()].find((name) => text(next.get(name)) !== text(slots.get(name)));
    // `load` runs once the graph is stable without it: what turns a slot off is known by then.
    if (moved === undefined && loads.due.length > 0) {
      // A `load` that throws does not hide the wrong package of a slot that is on.
      const wrong = refusedSlots(nodes, loads).filter(
        ({ issue }) => issue.problem.kind === "range" || issue.problem.kind === "copies",
      );
      for (const load of loads.due) await load(wrong);
      // The module in place of another one loads its own slots: they are read again from the roots.
      if (forgetReplaced(loads, reach)) slots = new Map();
      continue;
    }
    // A cycle is judged on the last read only: a change can remove the one of an earlier read.
    const chain = moved === undefined || read === READS ? cycleOf(nodes) : undefined;
    if (chain !== undefined) {
      const [owner = ""] = chain;
      const closing = nodes.get(owner)?.requests.find((request) => request.slotOf === chain.at(-2));
      const received = chain.map((name) => `"${name}"`).join(" brings ");
      const expected = "modules that do not bring each other";
      return refused(closing?.path ?? "modules", expected, received, owner);
    }
    if (moved === undefined) {
      const record = recordOf(config);
      const replaced: ReplacedList[] = [];
      const higher = (a: Request, b: Request) => above(a, b, reach);
      const authors = new Map<string, Authors>();
      for (const [name, node] of nodes) {
        const key = node.entry.mod.meta.configKey;
        const reads = key !== undefined && defaults.some((each) => each.name === name);
        const section = reads ? record[key] : undefined;
        issues.push(...requestIssues(node, section, order, reach));
        const written = section === undefined ? undefined : { path: `${key}`, options: section };
        replaced.push(...replacedLists([...node.requests, ...node.replaced], written, higher));
        const { broughtBy, requests } = node;
        const brings = bringsOf(node.path, slots.get(name));
        authors.set(name, { broughtBy, brings, requests, section: written });
      }
      const loaded = flatten(roots, nodes, order);
      const refused = refusedSlots(nodes, loads);
      const { optional } = loads;
      return { loaded, issues, replaced, authors, above: higher, refused, optional };
    }
    if (read === READS) {
      const expected = "`modules()` that gives the same modules for the same options";
      const received = `"${moved}" still changes them after ${READS} reads`;
      return refused(nodes.get(moved)?.path ?? "modules", expected, received, moved);
    }
    slots = next;
    read += 1;
  }
}
