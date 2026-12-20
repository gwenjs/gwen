import type { Fence } from "./fences.js";
import type { GuidePage } from "./guide-fences.js";

export interface Guarded {
  fences: Fence[];
  pages: string[];
  problems: string[];
}

export function collectGuarded(_pages: readonly GuidePage[]): Guarded {
  return { fences: [], pages: [], problems: [] };
}

export function guardedPagesOnDisk(): GuidePage[] {
  return [];
}
