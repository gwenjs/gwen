/**
 * Named collision layers. Error code strings are chosen by the caller.
 */

import { GwenError } from "@gwenjs/schema";
import { tableId, type PhysicsGroup } from "./collision-groups.js";
import { PhysicsErrorCodes } from "./errors.generated.js";
import type { GroupSelector, LayerSelector } from "./types.js";

/** What the options of one collider say about who it touches. */
export interface ColliderBits {
  readonly group?: PhysicsGroup | undefined;
  readonly layer?: LayerSelector | undefined;
  readonly mask?: LayerSelector | undefined;
}

/** Maximum collision layers. A u32 mask has 32 bits. */
export const MAX_LAYERS = 32;

/** Mask with every layer bit set. */
export const LAYER_ALL = 0xffffffff;

/**
 * Codes passed to `LayerRegistry`'s `onError`.
 * They carry no dimension prefix. The dimension package maps them onto its own codes.
 */
export const LAYER_ERROR_CODES = {
  LAYER_LIMIT: "LAYER_LIMIT",
  LAYER_UNKNOWN: "LAYER_UNKNOWN",
  LAYER_BIT_RANGE: "LAYER_BIT_RANGE",
} as const;

/** Dev only: a world holds one table, that of the first group used in it. */
function checkTable(first: PhysicsGroup, group: PhysicsGroup): void {
  if (first[tableId] === group[tableId]) return;
  throw new GwenError(
    PhysicsErrorCodes.SECOND_COLLISION_TABLE,
    `Group "${group.name}" and group "${first.name}" come from two tables, and a ` +
      `world holds one. Keep one table. After an edit of the table, reload the page.`,
    { composable: "defineCollisions" },
  );
}

/**
 * Resolves layer names to a u32 mask.
 * Constructed once per plugin. `onError` throws the caller's error.
 */
export class LayerRegistry {
  private readonly bits: Record<string, number>;
  private readonly onError: (code: string, what: string) => never;
  // Dev only, and `declare`: a production build has no such field.
  /** The first group used: its table is the one of this world. */
  declare private first?: PhysicsGroup;
  declare private warned?: boolean;

  constructor(layers: Record<string, number>, onError: (code: string, what: string) => never) {
    this.onError = onError;
    const names = Object.keys(layers);
    if (names.length > MAX_LAYERS) {
      onError(
        LAYER_ERROR_CODES.LAYER_LIMIT,
        `A layer registry accepts at most ${MAX_LAYERS} layers, received ${names.length}.`,
      );
    }
    for (const name of names) {
      const bit = layers[name];
      if (bit === undefined || !Number.isInteger(bit) || bit < 0 || bit > MAX_LAYERS - 1) {
        onError(
          LAYER_ERROR_CODES.LAYER_BIT_RANGE,
          `Layer "${name}" bit ${String(bit)} is outside 0..${MAX_LAYERS - 1}.`,
        );
      }
    }
    this.bits = layers;
  }

  /**
   * The membership and the filter of one collider, in both dimensions. A `group` wins over
   * `layer` and `mask`. With none, an unset one is every layer, and an empty list is `emptyList`.
   *
   * @throws {GwenError} Dev only: `PHYSICS:SECOND_COLLISION_TABLE` for a group of another table
   * than the first one used here.
   */
  bitsOf(
    { group, layer, mask }: ColliderBits,
    emptyList: number,
    owner: { readonly log: { warn(message: string): void } },
  ): [membership: number, filter: number] {
    if (group === undefined) {
      return [this.select(layer, "layer", emptyList), this.select(mask, "mask", emptyList)];
    }
    if (__GWEN_DEV__) {
      checkTable((this.first ??= group), group);
      if (!this.warned && (layer !== undefined || mask !== undefined)) {
        this.warned = true;
        owner.log.warn(
          `[PHYSICS:GROUP_AND_LAYER] A collider has the group "${group.name}" and a \`layer\` ` +
            `or a \`mask\`: the group is used. Remove its \`layer\` and \`mask\`.`,
        );
      }
    }
    return [group.membership, group.filter];
  }

  /**
   * The mask of one side of a collider or of a query. Unset is every layer, an empty list is
   * `emptyList`. A name becomes `1 << bit`, a number is kept, a group is its `membership`, and a
   * list is OR-ed.
   *
   * @throws {GwenError} Dev only: `PHYSICS:SECOND_COLLISION_TABLE` for a group of another table
   * than the first one used here.
   */
  select(sel: LayerSelector | GroupSelector | undefined, role: string, emptyList: number): number {
    if (sel === undefined) return LAYER_ALL;
    if (Array.isArray(sel) && sel.length === 0) return emptyList;
    return this.combine(sel, role);
  }

  /** `select` past an unset or empty selector: an unset item of a list throws. */
  private combine(sel: LayerSelector | GroupSelector, role: string): number {
    if (typeof sel === "number") return sel >>> 0;
    if (typeof sel === "string") return this.maskOf(sel, role);
    if ("membership" in sel) {
      if (__GWEN_DEV__) checkTable((this.first ??= sel), sel);
      return sel.membership;
    }
    let mask = 0;
    for (const item of sel) mask |= this.combine(item, role);
    return mask >>> 0;
  }

  private maskOf(name: string, role: string): number {
    const bit = this.bits[name];
    if (bit === undefined) return this.unknown(name, role);
    return (1 << bit) >>> 0;
  }

  private unknown(name: string, role: string): never {
    const known = Object.keys(this.bits).join(", ");
    this.onError(
      LAYER_ERROR_CODES.LAYER_UNKNOWN,
      `Unknown layer "${name}" in ${role}. Declared layers: [${known}].`,
    );
  }
}

/**
 * Declares named layers. Returns the same object.
 * Warns when two values share a bit. The values are read when the code runs.
 */
export function defineLayers<T extends Record<string, number>>(
  definition: T,
): { [K in keyof T]: number } {
  const values = Object.values(definition);
  for (let i = 0; i < values.length; i += 1) {
    for (let j = i + 1; j < values.length; j += 1) {
      const left = values[i];
      const right = values[j];
      if (left === undefined || right === undefined || (left & right) === 0) continue;
      console.warn(
        `[gwen:physics-core] defineLayers: layers at index ${i} and ${j} share bits (${left} & ${right} = ${left & right}).`,
      );
    }
  }
  return definition;
}
