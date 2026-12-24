/**
 * @file The reusable rows of one `init` run, one per prefab slot. A row is reset from the defaults
 * at the first write of a lease, then written in place. Defaults and patches are only read.
 */

import type { SchemaType } from "@gwenjs/schema";
import { uncheckedAt } from "@gwenjs/kit";

import type { AnyPrefab } from "./define-prefab";

type Fields = Record<string, unknown>;
type Slot = AnyPrefab["components"][number];

/** Both lanes of an entity field with no default: no live entity. */
const NULL_LANE = 4294967295;
const ENTITY_LANES = ["index", "generation"];
const NOTHING: Fields = {};

interface Field {
  readonly key: string;
  readonly type: SchemaType["type"];
  /** The lanes of a field that is an object (vec, quat, color, entity). */
  readonly lanes: readonly string[] | undefined;
  /** The object the row holds for such a field. */
  readonly own: Fields;
}

interface SlotRow {
  readonly row: Fields;
  readonly fields: readonly Field[];
  /** The lease that reset the row last. */
  lease: number;
}

/** The rows of one run, by prefab slot. */
export type RunRows = WeakMap<Slot, SlotRow>;

function isKeyed(value: unknown): value is Fields {
  return typeof value === "object" && value !== null;
}

/**
 * What a fresh spawn holds in a field with no default. `NaN` for an `i64` or `u64`: writing it
 * throws the `RangeError` of a spawn that left the field out.
 */
function blank(type: SchemaType["type"]): unknown {
  if (type === "i32" || type === "u32") return 0;
  if (type === "bool") return false;
  return type === "string" ? "" : Number.NaN;
}

/** Writes one field. An object is copied lane by lane into the row's own object. */
function put(slot: SlotRow, field: Field, value: unknown): void {
  const { key, type, lanes, own } = field;
  if (lanes === undefined || !isKeyed(value)) {
    slot.row[key] = value;
    return;
  }
  const missing = type === "entity" ? NULL_LANE : 0;
  for (let i = 0; i < lanes.length; i += 1) {
    const name = uncheckedAt(lanes, i);
    const lane = value[name];
    own[name] = typeof lane === "number" ? lane : missing;
  }
  slot.row[key] = own;
}

function createSlotRow(slot: Slot): SlotRow {
  const fields = Object.entries(slot.def.schema).map(([key, field]) => ({
    key,
    type: field.type,
    lanes: "fields" in field ? field.fields : field.type === "entity" ? ENTITY_LANES : undefined,
    own: {},
  }));
  return { row: {}, fields, lease: 0 };
}

/** Whether the component of `slots[at]` comes earlier too: a hand-built prefab can list one twice. */
export function listedBefore(slots: AnyPrefab["components"], at: number): boolean {
  const { name } = uncheckedAt(slots, at).def;
  for (let i = 0; i < at; i += 1) if (uncheckedAt(slots, i).def.name === name) return true;
  return false;
}

/** The row of `slot`. The first call of a lease resets it: slot default, component default, blank. */
export function openRow(rows: RunRows, slot: Slot, lease: number): SlotRow {
  let state = rows.get(slot);
  if (state === undefined) rows.set(slot, (state = createSlotRow(slot)));
  if (state.lease === lease) return state;
  state.lease = lease;
  const own: unknown = slot.defaults;
  const shared: unknown = slot.def.defaults;
  for (let i = 0; i < state.fields.length; i += 1) {
    const field = uncheckedAt(state.fields, i);
    const value =
      (isKeyed(own) ? own[field.key] : undefined) ??
      (isKeyed(shared) ? shared[field.key] : undefined);
    put(state, field, value ?? (field.lanes === undefined ? blank(field.type) : NOTHING));
  }
  return state;
}

/**
 * Copies the own fields of `patch` into the row of `slot`. Nothing of `patch` is kept. A field
 * given as `undefined` is left out: the pool writer skips it, so the slot would keep its last value.
 */
export function writeRow(rows: RunRows, slot: Slot, lease: number, patch: object): void {
  const state = openRow(rows, slot, lease);
  if (!isKeyed(patch)) return;
  for (let i = 0; i < state.fields.length; i += 1) {
    const field = uncheckedAt(state.fields, i);
    if (!Object.prototype.hasOwnProperty.call(patch, field.key)) continue;
    const value = patch[field.key];
    if (value !== undefined) put(state, field, value);
  }
}

/** The row of `slot`, or `undefined` when this lease did not write it. */
export function writtenRow(rows: RunRows, slot: Slot, lease: number): object | undefined {
  const state = rows.get(slot);
  return state?.lease === lease ? state.row : undefined;
}

/** A copy that shares no object with the reusable row, for a queued add. */
export function detachRow(row: object): object {
  const copy: Fields = {};
  for (const [key, value] of Object.entries(row)) {
    copy[key] = isKeyed(value) ? { ...value } : value;
  }
  return copy;
}
