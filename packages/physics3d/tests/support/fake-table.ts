import { readdirSync } from "node:fs";
import type { Physics3DWasmBridge } from "../../src/plugin/bridge";
import { PHYSICS3D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import { fullBridge } from "./full-bridge";
import { BUILD, lockParamCounts } from "./lock";

type Bridge = Physics3DWasmBridge;

/** The name of an export the plugin reads. */
export type ExportName = (typeof PHYSICS3D_WASM_EXPORTS)[number];

declare const fakeTableBrand: unique symbol;

/** A table `fakeTable` built and checked: the bridge type plus a type-only brand, so a literal is refused. */
export type FakeTable = Bridge & { readonly [fakeTableBrand]: true };

/** The exports a test hands to `fakeTable`; `undefined` says "missing". */
export type Exports = { [K in keyof Bridge]?: Bridge[K] | undefined };

/** The variant a fake `wasm:bridge` service reports. */
export type FakeVariant = "light" | "physics2d" | "physics3d";

/** What a fake `wasm:bridge` service does besides answering the table. */
export interface FakeBridgeOptions {
  /** The variant the service reports. Default `"physics3d"`. */
  readonly variant?: FakeVariant;
  /** The linear memory. Default: one fresh page. `null`: the bridge has no memory. */
  readonly memory?: { readonly buffer: ArrayBufferLike } | null;
  /** Answer of `allocSharedBuffer`. Default: `0`. */
  readonly alloc?: (byteLength: number) => number;
  /** Called by `freeSharedBuffer`. Default: nothing. */
  readonly free?: (ptr: number, byteLength: number) => void;
  /** Members spread last into the service, so a file can re-point one. */
  readonly extra?: object;
}

/** The exports each `fakeTable` table declared absent, and each `dropExport` removed. */
const absences = new WeakMap<object, Set<string>>();

/** The own member `name` of `table`, or `undefined` when it has none. */
function memberOf(table: object, name: string): unknown {
  return Object.getOwnPropertyDescriptor(table, name)?.value;
}

/**
 * Kinds 1 and 2: an own key the build does not export, and a function that takes more
 * parameters than the build's. A spy with no parameters has `length` 0, so it always passes the arity check.
 *
 * @param table - Any object a test hands as an export table.
 * @returns One line per fault, empty when aligned.
 */
export function nameArityFaults(table: object): string[] {
  const counts = lockParamCounts();
  const faults: string[] = [];
  for (const [key, value] of Object.entries(table)) {
    const count = counts.get(key);
    if (count === undefined) {
      faults.push(`${key}: not an export of the ${BUILD} build`);
      continue;
    }
    if (typeof value === "function" && value.length > count) {
      faults.push(`${key}: fake takes ${value.length} arguments, the build takes ${count}`);
    }
  }
  return faults;
}

/**
 * The four fault kinds: the two of `nameArityFaults`, a used export that is missing and not
 * declared absent, and a declared absence that is present.
 *
 * @param table - Any object a test hands as an export table.
 * @param absent - The exports the test declares absent (not a function).
 * @returns One line per fault, empty when aligned.
 */
export function tableFaults(table: object, absent: readonly string[]): string[] {
  const faults = nameArityFaults(table);
  for (const name of PHYSICS3D_WASM_EXPORTS) {
    const present = typeof memberOf(table, name) === "function";
    if (!present && !absent.includes(name)) faults.push(`${name}: missing and not declared absent`);
  }
  for (const name of absent) {
    if (typeof memberOf(table, name) === "function")
      faults.push(`${name}: declared absent but present`);
  }
  return faults;
}

/** Throws one `Error` that holds every fault line, when `faults` is not empty. */
function throwFaults(faults: readonly string[]): void {
  if (faults.length > 0) {
    throw new Error(`fake table out of line with the ${BUILD} build:\n${faults.join("\n")}`);
  }
}

/**
 * An export table: the `fullBridge` no-ops, then `exports`, minus `absent`. It throws when the
 * table is out of line with the lock, and it refuses a new key.
 *
 * @param exports - The exports the test sets or overrides.
 * @param options - `absent`: the exports the test declares absent on purpose.
 */
export function fakeTable(
  exports: Exports = {},
  options: { readonly absent?: readonly ExportName[] } = {},
): FakeTable {
  const absent = options.absent ?? [];
  const table: Exports = { ...fullBridge };
  for (const name of absent) delete table[name];
  Object.assign(table, exports);
  throwFaults(tableFaults(table, absent));
  absences.set(table, new Set(absent));
  Object.preventExtensions(table);
  return table as FakeTable; // boundary: the checks above prove the table; absent exports are the test's declared lie
}

/** Removes an export from a table after creation, and records it as declared absent. */
export function dropExport(table: FakeTable, name: ExportName): void {
  const view: Exports = table;
  delete view[name];
  const dropped = absences.get(table) ?? new Set<string>();
  dropped.add(name);
  absences.set(table, dropped);
}

/**
 * A fake `wasm:bridge` service over `table`, the engine member that answers it, and the swap.
 *
 * @param table - The first table `engine()` answers.
 * @param options - Variant, memory, shared-buffer behaviour, extra service members.
 */
export function fakeBridge(table: FakeTable, options: FakeBridgeOptions = {}) {
  let base = table;
  let temporary: { table: FakeTable; left: number } | undefined;
  const memory =
    options.memory === undefined ? new WebAssembly.Memory({ initial: 1 }) : options.memory;
  const peek = (): FakeTable =>
    temporary !== undefined && temporary.left > 0 ? temporary.table : base;
  const service = {
    variant: options.variant ?? "physics3d",
    engine: (): FakeTable => {
      if (temporary !== undefined && temporary.left > 0) {
        temporary.left -= 1;
        return temporary.table;
      }
      temporary = undefined;
      return base;
    },
    getLinearMemory: () => memory,
    allocSharedBuffer: options.alloc ?? ((): number => 0),
    freeSharedBuffer: options.free ?? ((): void => {}),
    ...options.extra,
  };
  return {
    service,
    /** Swaps the table. With `reads`, for that many `engine()` reads, then the previous one. */
    useTable(next: FakeTable, reads?: number): void {
      if (reads === undefined) {
        base = next;
        temporary = undefined;
      } else {
        temporary = { table: next, left: reads };
      }
    },
    /** Answers `service` for `"wasm:bridge"` after the fault check; any other name: `undefined`. */
    tryInject: (name: string): unknown => {
      if (name !== "wasm:bridge") return undefined;
      const current = peek();
      throwFaults(tableFaults(current, [...(absences.get(current) ?? [])]));
      return service;
    },
  };
}

/**
 * The sources of `tests/` and `bench/` under `root` (the package root, with a trailing slash),
 * outside `tests/support`, the alignment tests and any `tmp-` directory a test creates there.
 */
export function scannedFiles(root: string): string[] {
  return ["tests", "bench"].flatMap((dir) =>
    readdirSync(`${root}${dir}`, { recursive: true, encoding: "utf8" })
      .map((entry) => `${dir}/${entry}`)
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
      .filter((file) => !file.startsWith("tests/support/"))
      .filter((file) => !file.split("/").some((part) => part.startsWith("tmp-")))
      .filter((file) => !file.endsWith("fake-table-alignment.test.ts")),
  );
}
