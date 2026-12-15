/**
 * No package entry exports a mutable module-level store (#59, D-59-b).
 */
import { describe, expect, it } from "vitest";
import * as physics2d from "../src/index";

const packageEntries: ReadonlyArray<readonly [string, object]> = [["@gwenjs/physics2d", physics2d]];

/** The `[name, value]` pairs of an entry. A module namespace reads each export through its getter. */
function exportsOf(entryModule: object): Array<[string, unknown]> {
  return Object.entries(entryModule).filter(([name]) => name !== "__esModule");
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
      const pairs = exportsOf(entryModule);
      expect(pairs.length, `${entry} has no exports`).toBeGreaterThan(0);
      for (const [name, value] of pairs) {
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
