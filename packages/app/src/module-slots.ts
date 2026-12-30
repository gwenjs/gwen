/** @file What the key `modules` of a call changes in the slots of a module (Node.js only). */

import {
  isGwenModuleBare,
  isGwenModuleCall,
  type AnyGwenModule,
  type GwenModuleBare,
  type GwenModuleCall,
} from "@gwenjs/kit/module";
import { formatReceived, type GwenConfigIssue } from "@gwenjs/schema";
import { isPlainRecord } from "./merge";
import { byEntry, codeName, codeRecord } from "./module-conflicts";
import { readEntry } from "./module-entry-value";
import type { Writer } from "./module-sources";

/** One place that asks for a module: the entry of the list, or a slot of another module. */
export interface Request {
  /** `meta.name` of the module that writes it. Absent when the game writes it. */
  readonly by?: string | undefined;
  /** `meta.name` of the module that has the slot. Absent for the entry of the list. */
  readonly slotOf?: string;
  /** Where the request is written, as the game would write it. */
  readonly path: string;
  readonly options: Readonly<Record<string, unknown>>;
  /** The key `modules` of the call or of the record: changes to the slots of the asked module. */
  readonly changes: unknown;
}

/** A slot that holds a module once the changes are applied, and what asks for it there. */
export interface Slot {
  readonly path: string;
  readonly mod: AnyGwenModule;
  readonly requests: readonly Request[];
  /** The requests of modules that a call of this same module by the game replaced. */
  readonly replaced?: readonly Request[];
}

/** The writer of `a` is above the one of `b`. */
export type Above = (a: Request, b: Request) => boolean;

/** One value written for one slot. */
interface Write {
  readonly slot: string;
  readonly by: string | undefined;
  readonly path: string;
  readonly value: unknown;
}

/** What `modules()` gives a slot. */
export interface Given {
  /** Made by `optionalModule`: a write can be `false`. */
  readonly optional: boolean;
  /** Called when a write turns the slot off, with the one who writes it. */
  readonly off: (by: Writer) => void;
  /** The module of the slot, `undefined` when it has none or it is not loaded yet. */
  readonly entry: () => GwenModuleCall | GwenModuleBare | undefined;
}

/** What a write says: options of the module of the slot, with `mod` another module, or `off`. */
interface Said {
  readonly off?: true;
  readonly mod?: GwenModuleCall["module"];
  readonly options: Readonly<Record<string, unknown>>;
  readonly changes: unknown;
}

type Change = Request & Said & Write;

const ONCE = "one module: write the slot once";

/** What a written value says, or what was expected instead. */
function read(value: unknown, optional: boolean): Said | string {
  if (isGwenModuleCall(value) || isGwenModuleBare(value)) return readEntry(value);
  if (isPlainRecord(value) && value["kind"] !== "gwen:optional-slot") {
    const { modules: changes, ...options } = value;
    return { options, changes };
  }
  if (value === false && optional) return { off: true, options: {}, changes: undefined };
  if (value === false) return "options or a module: the slot is not optional";
  return "options of the slot, a module, or undefined";
}

/** What `requests` write for the slots `names` of `owner`. Another name is refused. */
export function writesOf(
  owner: string,
  requests: readonly Request[],
  names: readonly string[],
  issues: GwenConfigIssue[],
): Write[] {
  const known =
    names.length === 0
      ? `no slot: "${owner}" brings no module`
      : `a slot of "${owner}": ${names.map((name) => `"${name}"`).join(", ")}`;
  return requests.flatMap(({ by, path, changes }) => {
    const refuse = (at: string, expected: string, value: unknown): Write[] => {
      issues.push({ path: at, expected, received: formatReceived(value), owner });
      return [];
    };
    if (changes === undefined) return [];
    if (!isPlainRecord(changes)) {
      return refuse(`${path}.modules`, "a record of slot changes", changes);
    }
    return Object.entries(changes).flatMap(([slot, value]) => {
      const at = `${path}.modules.${slot}`;
      if (value === undefined) return [];
      return names.includes(slot) ? [{ slot, by, path: at, value }] : refuse(at, known, value);
    });
  });
}

/** The game writes a slot once. Two modules, neither above, agree or a module above decides. */
function refuseConflicts(
  owner: string,
  changes: readonly Change[],
  above: Above,
  issues: GwenConfigIssue[],
): void {
  const said = ({ mod, value }: Change) =>
    mod === undefined ? formatReceived(value) : `module "${mod.meta.name}"`;
  const differ = (a: Change, b: Change) => a.off !== b.off || a.mod?.meta.name !== b.mod?.meta.name;
  const [first, ...rest] = changes.filter((change) => change.by === undefined).sort(byEntry);
  for (const other of rest) {
    if (first === undefined || !differ(first, other)) continue;
    const received = `${said(first)} here, ${said(other)} at ${other.path}`;
    issues.push({ path: first.path, expected: ONCE, received, owner });
  }
  const kits = changes.filter((change) => change.by !== undefined);
  for (const [at, a] of kits.entries()) {
    for (const b of kits.slice(at + 1)) {
      if (above(a, b) || above(b, a) || !differ(a, b)) continue;
      // From above, a module or `false` settles. Against a `false`, options settle too.
      const settles = (high: Change) => high.mod || high.off || a.off || b.off;
      if (changes.some((high) => settles(high) && above(high, a) && above(high, b))) continue;
      const received = `${said(a)} from "${a.by}", ${said(b)} from "${b.by}"`;
      const line = `${codeName(owner)}({ modules: ${codeRecord([a.slot])} })`;
      const expected = `one change: write \`${line}\` in \`modules\`, \`...\` being a module`;
      const by = b.by ?? owner;
      issues.push({ path: b.path, expected, received, owner: by, conflictsWith: a.by ?? owner });
    }
  }
}

/** The calls of a module that no module above them replaces with another call. */
function replacersOf(on: readonly Change[], above: Above): Change[] {
  return on.filter((change) => change.mod && !on.some((high) => high.mod && above(high, change)));
}

/**
 * What modules ask of `mod` in a slot that the game gives `mod` with a call: the requests that no
 * module above them replaced with a module or `false`. Plain options are for the module below them.
 */
function underCall(
  owner: string,
  path: string,
  value: GwenModuleCall | GwenModuleBare | undefined,
  mod: AnyGwenModule,
  changes: readonly Change[],
  above: Above,
): Request[] {
  const held = value === undefined ? undefined : readEntry(value);
  const kits = changes.filter((change) => change.by !== undefined);
  const replaces = (change: Change) => change.mod !== undefined || change.off === true;
  const isMod = (change: Change) => change.mod?.meta.name === mod.meta.name;
  const own = held?.mod.meta.name === mod.meta.name;
  const requests: Request[] = kits.filter((request) => {
    if (request.off || kits.some((high) => replaces(high) && above(high, request))) return false;
    if (request.mod) return isMod(request);
    const below = replacersOf(
      kits.filter((call) => above(request, call)),
      above,
    );
    return below.length > 0 ? below.some(isMod) : own || replacersOf(kits, above).some(isMod);
  });
  if (!own || kits.some(replaces)) return requests;
  const { options, changes: below } = held;
  return [{ by: owner, slotOf: owner, path, options, changes: below }, ...requests];
}

/** The slot at `path`, which `modules()` gives `given`: nothing when it ends with no module. */
export function changedSlot(
  owner: string,
  path: string,
  given: Given,
  writes: readonly Write[],
  above: Above,
  issues: GwenConfigIssue[],
): Slot[] {
  const changes = writes.flatMap((write): Change[] => {
    const said = read(write.value, given.optional);
    if (typeof said !== "string") return [{ ...write, ...said, slotOf: owner }];
    const received = formatReceived(write.value);
    issues.push({ path: write.path, expected: said, received, owner });
    return [];
  });
  refuseConflicts(owner, changes, above, issues);
  const on = changes.filter((change) => !change.off);
  // A `false` holds unless a write above it turns the slot on again.
  const offs = changes.filter((change) => change.off && !on.some((high) => above(high, change)));
  // The one above all is named, so the game over a module. Two neither above: the first. A read
  // with a cycle has a module above itself: the order picks the name, never whether the slot is off.
  const off = offs.find((low) => !offs.some((high) => above(high, low))) ?? offs[0];
  if (off !== undefined) {
    const { by, path: at } = off;
    given.off(by === undefined ? { from: "game", at } : { from: "module", module: by, at });
    return [];
  }
  const replacers = replacersOf(on, above);
  const mod = replacers[0]?.mod;
  if (mod === undefined) {
    const value = given.entry();
    if (value === undefined) return [];
    const held = readEntry(value);
    const own = { by: owner, slotOf: owner, path, options: held.options, changes: held.changes };
    return [{ path, mod: held.mod, requests: [own, ...on] }];
  }
  // The options for the replaced module drop: the ones of the writers below a replacer.
  const requests = on.filter((change) =>
    change.mod
      ? replacers.includes(change) && change.mod.meta.name === mod.meta.name
      : !replacers.some((replacer) => above(replacer, change)),
  );
  if (replacers[0]?.by !== undefined) return [{ path, mod, requests }];
  // `load` does not run for a slot the game gives a module: an optional slot's own module is unread.
  const value = given.optional ? undefined : given.entry();
  const replaced = underCall(owner, path, value, mod, changes, above);
  return [{ path, mod, requests, replaced }];
}
