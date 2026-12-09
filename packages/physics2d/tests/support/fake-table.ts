import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import type { PHYSICS2D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import { fullBridge } from "./full-bridge";

type Bridge = Physics2DWasmBridge;
export type ExportName = (typeof PHYSICS2D_WASM_EXPORTS)[number];
declare const fakeTableBrand: unique symbol;
/** A table `fakeTable` built: the bridge type plus a type-only brand, so a literal is refused. */
export type FakeTable = Bridge & { readonly [fakeTableBrand]: true };
/** The exports a test hands to `fakeTable`; `undefined` says "missing". */
export type Exports = { [K in keyof Bridge]?: Bridge[K] | undefined };
export type FakeVariant = "light" | "physics2d" | "physics3d";
export interface FakeBridgeOptions {
  readonly variant?: FakeVariant;
  readonly memory?: { readonly buffer: ArrayBufferLike } | null;
  readonly alloc?: (byteLength: number) => number;
  readonly free?: (ptr: number, byteLength: number) => void;
  readonly extra?: object;
}

// STUB: the test commit only. The next commit fills these.
export function nameArityFaults(_table: object): string[] {
  return [];
}
export function tableFaults(_table: object, _absent: readonly string[]): string[] {
  return [];
}
export function fakeTable(
  exports: Exports = {},
  _options: { readonly absent?: readonly ExportName[] } = {},
): FakeTable {
  const table = { ...fullBridge, ...exports };
  return table as FakeTable; // boundary: stub
}
export function dropExport(table: FakeTable, name: ExportName): void {
  Reflect.deleteProperty(table, name);
}
export function fakeBridge(table: FakeTable, options: FakeBridgeOptions = {}) {
  const service = {
    variant: options.variant ?? "physics2d",
    engine: () => table,
    getLinearMemory: () => options.memory ?? null,
    allocSharedBuffer: options.alloc ?? (() => 0),
    freeSharedBuffer: options.free ?? (() => {}),
    ...options.extra,
  };
  return {
    service,
    useTable(_next: FakeTable, _reads?: number): void {},
    tryInject: (name: string): unknown => (name === "wasm:bridge" ? service : undefined),
  };
}
