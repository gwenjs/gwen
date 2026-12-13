import { GwenError } from "@gwenjs/schema";
import type { ChunkColumns, ComponentDef } from "@gwenjs/schema";
import type { ComponentSchema, SchemaType } from "../schema.js";
import { CoreErrorCodes } from "../errors.generated.js";
import type { LaneArray, ViewableLaneKind } from "./chunk-lanes.js";

interface FieldPlan {
  readonly key: string;
  readonly parts: readonly string[];
}

export interface DefPlan {
  readonly fields: readonly FieldPlan[];
  readonly laneStart: number;
  readonly laneCount: number;
}

function partsFor(type: SchemaType["type"]): readonly string[] | null {
  switch (type) {
    case "f32":
    case "f64":
    case "i32":
    case "u32":
    case "bool":
      return SCALAR;
    case "entity":
      return ENTITY;
    case "vec2":
      return VEC2;
    case "vec3":
      return VEC3;
    case "vec4":
    case "quat":
      return VEC4;
    case "color":
      return COLOR;
    case "i64":
    case "u64":
    case "string":
      return null;
    default: {
      const unexpected: never = type;
      throw new GwenError(
        CoreErrorCodes.COMPONENT_LAYOUT_INVALID,
        `Component layout invalid: ${String(unexpected)}.`,
      );
    }
  }
}

const SCALAR: readonly string[] = ["scalar"];
const VEC2: readonly string[] = ["x", "y"];
const VEC3: readonly string[] = ["x", "y", "z"];
const VEC4: readonly string[] = ["x", "y", "z", "w"];
const COLOR: readonly string[] = ["r", "g", "b", "a"];
const ENTITY: readonly string[] = ["index", "generation"];

function kindFor(type: SchemaType["type"]): ViewableLaneKind | null {
  switch (type) {
    case "f32":
    case "vec2":
    case "vec3":
    case "vec4":
    case "quat":
    case "color":
      return 0;
    case "f64":
      return 1;
    case "i32":
      return 2;
    case "u32":
    case "entity":
      return 3;
    case "bool":
      return 4;
    case "i64":
    case "u64":
    case "string":
      return null;
    default: {
      const unexpected: never = type;
      throw new GwenError(
        CoreErrorCodes.COMPONENT_LAYOUT_INVALID,
        `Component layout invalid: ${String(unexpected)}.`,
      );
    }
  }
}

export function planQuery(components: readonly ComponentDef[]): {
  plans: DefPlan[];
  kinds: ViewableLaneKind[];
} {
  const plans: DefPlan[] = [];
  const kinds: ViewableLaneKind[] = [];
  for (let defIndex = 0; defIndex < components.length; defIndex += 1) {
    const def = components[defIndex];
    if (def === undefined) continue;
    const fields: FieldPlan[] = [];
    const laneStart = kinds.length;
    const schema: ComponentSchema = def.schema;
    for (const key of Object.keys(schema)) {
      const field = schema[key];
      if (!field) {
        throw new GwenError(
          CoreErrorCodes.COMPONENT_LAYOUT_INVALID,
          `Component layout invalid: ${key}.`,
        );
      }
      const parts = partsFor(field.type);
      const kind = kindFor(field.type);
      if (parts === null || kind === null) continue;
      fields.push({ key, parts });
      for (let part = 0; part < parts.length; part += 1) kinds.push(kind);
    }
    plans.push({ fields, laneStart, laneCount: kinds.length - laneStart });
  }
  return { plans, kinds };
}

export function sameLaneSlice(
  cached: readonly LaneArray[],
  lanes: readonly LaneArray[],
  plan: DefPlan,
): boolean {
  if (cached.length !== plan.laneCount) return false;
  for (let lane = 0; lane < plan.laneCount; lane += 1) {
    if (cached[lane] !== lanes[plan.laneStart + lane]) return false;
  }
  return true;
}

export function asChunkColumns<D extends ComponentDef>(record: unknown): ChunkColumns<D> {
  // Field names are read from the schema at runtime, so the record has no
  // static shape. buildColumns omits string and 64-bit fields, which is what
  // ChunkColumns erases. This is the only cast on the chunk path.
  return record as ChunkColumns<D>; // boundary: column names come from the schema at runtime, so the record has no static shape
}

export function buildColumns(plan: DefPlan, lanes: readonly LaneArray[]): Record<string, unknown> {
  const columns: Record<string, unknown> = {};
  let cursor = plan.laneStart;
  for (let fieldIndex = 0; fieldIndex < plan.fields.length; fieldIndex += 1) {
    const field = plan.fields[fieldIndex];
    if (field === undefined) continue;
    if (field.parts.length === 1 && field.parts[0] === "scalar") {
      columns[field.key] = lanes[cursor];
      cursor += 1;
      continue;
    }
    const group: Record<string, LaneArray | undefined> = {};
    for (let part = 0; part < field.parts.length; part += 1) {
      const name = field.parts[part];
      if (name === undefined) continue;
      group[name] = lanes[cursor];
      cursor += 1;
    }
    columns[field.key] = group;
  }
  return columns;
}
