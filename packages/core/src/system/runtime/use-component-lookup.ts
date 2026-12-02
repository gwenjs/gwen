import { useEngine } from "../../engine/context";
import type { ComponentDef } from "./define-system";

/** Skeleton: finds nothing yet. */
export function useComponentLookup(_def: ComponentDef) {
  useEngine("useComponentLookup");
  return { locate: (_index: number, _generation: number): number => -1, columns: {} };
}
