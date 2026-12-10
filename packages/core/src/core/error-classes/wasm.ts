import { GwenError } from "@gwenjs/schema";
import type { GwenWasmError as SchemaGwenWasmError } from "@gwenjs/schema";
import { CoreErrorCodes, ENGINE_CODES } from "../../errors.generated.js";

/**
 * Codes a core WASM export puts on the thrown `Error`.
 * Panic is not in this set: a trap is `GwenWasmPanicError`, not `GwenWasmError`.
 */
export type CoreWasmErrorCode = (typeof ENGINE_CODES)[number];

/** True when `code` is one of the recoverable core WASM codes. */
export function isCoreWasmErrorCode(code: unknown): code is CoreWasmErrorCode {
  return typeof code === "string" && ENGINE_CODES.some((known) => known === code);
}

/**
 * Adds a period unless the text already ends with `.`, `?`, or `!`.
 * @internal Shared by the WASM load wrap. Not re-exported from the package index.
 */
export function toSentence(text: string): string {
  if (text.endsWith(".") || text.endsWith("?") || text.endsWith("!")) return text;
  return `${text}.`;
}

/**
 * Recoverable failure of one core WASM export.
 *
 * The type parameter defaults to `` `CORE:${string}` `` so other packages can
 * instantiate it with their own code union. Core never names a physics code.
 */
export class GwenWasmError<C extends string = `CORE:${string}`>
  extends GwenError
  implements SchemaGwenWasmError<C>
{
  override readonly code: C;
  readonly exportName: string;
  readonly cause: unknown;

  constructor(code: C, message: string, exportName: string, cause: unknown) {
    super(code, toSentence(message), { cause });
    this.name = "GwenWasmError";
    this.code = code;
    this.exportName = exportName;
    this.cause = cause;
  }
}

/**
 * The core binary's `gwen.fingerprint` has no single `abi` number, or not the
 * number this package expects. Thrown by `init` before any instance (#712).
 */
export class GwenCoreAbiError extends GwenError {
  override readonly code: typeof CoreErrorCodes.WASM_ABI_MISMATCH;
  readonly expected: number;
  readonly actual: number | null;

  constructor(expected: number, actual: number | null) {
    const code = CoreErrorCodes.WASM_ABI_MISMATCH;
    const shown = actual === null ? "null" : String(actual);
    super(code, `abi ${shown}, expected ${expected}.`, {
      composable: "initWasm",
      hint: __GWEN_DEV__
        ? "Rebuild the core WASM so its abi matches this package (pnpm build:wasm)."
        : undefined,
    });
    this.name = "GwenCoreAbiError";
    this.code = code;
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * A plugin WASM module declared an ABI version other than the core's.
 *
 * `actual` is null when `gwen_plugin_api_version` is absent, not a function,
 * or does not return a number. The module is not registered. The engine keeps
 * running. This is not emitted on the error bus.
 */
export class GwenWasmAbiError extends GwenError {
  override readonly code: typeof CoreErrorCodes.WASM_MODULE_ABI_MISMATCH;
  readonly module: string;
  readonly expected: number;
  readonly actual: number | null;

  constructor(
    moduleName: string,
    expected: number,
    actual: number | null,
    composable = "engine.loadWasmModule",
  ) {
    const shown = actual === null ? "none declared" : String(actual);
    super(
      CoreErrorCodes.WASM_MODULE_ABI_MISMATCH,
      `Plugin "${moduleName}" declares ABI version ${shown}, expected ${expected}.`,
      {
        composable,
        hint: __GWEN_DEV__
          ? "recompile the plugin against the current gwen-wasm-utils / ABI version."
          : undefined,
      },
    );
    this.name = "GwenWasmAbiError";
    this.code = CoreErrorCodes.WASM_MODULE_ABI_MISMATCH;
    this.module = moduleName;
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * A core WASM trap. This does not extend {@link GwenWasmError}: a catch of the
 * recoverable class must not swallow a panic.
 */
export class GwenWasmPanicError extends GwenError {
  override readonly code: typeof CoreErrorCodes.WASM_PANIC;
  readonly exportName: string | undefined;
  readonly cause: WebAssembly.RuntimeError;

  constructor(exportName: string | undefined, cause: WebAssembly.RuntimeError) {
    super(CoreErrorCodes.WASM_PANIC, toSentence(cause.message), { cause });
    this.name = "GwenWasmPanicError";
    this.code = CoreErrorCodes.WASM_PANIC;
    this.exportName = exportName;
    this.cause = cause;
  }
}
