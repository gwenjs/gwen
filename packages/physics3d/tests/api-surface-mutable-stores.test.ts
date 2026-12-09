/**
 * No package entry exports a mutable module-level store (#59, D-59-b).
 */
import { describe, expect, it } from "vitest";
import * as physics3d from "../src/index";

const packageEntries: ReadonlyArray<readonly [string, object]> = [["@gwenjs/physics3d", physics3d]];

function exportNames(entryModule: object): string[] {
  return Object.keys(entryModule).filter((name) => name !== "__esModule");
}

/** Module-namespace exports are getters. A copied value property is read as-is. */
function readExport(entryModule: object, name: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(entryModule, name);
  if (descriptor === undefined) {
    return undefined;
  }
  if (typeof descriptor.get === "function") {
    return descriptor.get.call(entryModule);
  }
  return descriptor.value;
}

function storeKind(value: unknown): string | undefined {
  if (value instanceof Map) return "Map";
  if (value instanceof Set) return "Set";
  if (value instanceof WeakMap) return "WeakMap";
  if (value instanceof WeakSet) return "WeakSet";
  if (value instanceof Array) return "Array";
  return undefined;
}

describe("package entries", () => {
  it("no package entry exports a mutable store", () => {
    const hits: string[] = [];
    for (const [entry, entryModule] of packageEntries) {
      const names = exportNames(entryModule);
      expect(names.length, `${entry} has no exports`).toBeGreaterThan(0);
      for (const name of names) {
        const value = readExport(entryModule, name);
        const kind = storeKind(value);
        // A frozen array cannot grow. Object.freeze does not stop Map.set or Set.add.
        if (kind === "Array" && Object.isFrozen(value)) continue;
        if (kind !== undefined) {
          hits.push(`${entry} exports ${name} (${kind})`);
        }
      }
    }
    expect(hits, hits.join("; ")).toEqual([]);
  });
});
