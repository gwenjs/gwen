import { GwenWasmError, GwenWasmPanicError, isCoreWasmErrorCode } from "../core/error-classes/wasm";

/** Export name recorded when {@link toGwenWasmError} sees a trap. */
export const trapExports = new WeakMap<WebAssembly.RuntimeError, string>();

/**
 * Map an export failure onto a typed error.
 * Internal: not on {@link WasmBridge} and not a method of {@link WasmBridgeImpl}.
 * `poison` marks the calling bridge after a trap.
 * `accepts` lets a caller recognise one more code prefix. Core codes stay
 * recognised without it. A trap is still {@link GwenWasmPanicError}.
 */
export function toGwenWasmError(
  err: unknown,
  exportName: string,
  poison: (cause: WebAssembly.RuntimeError) => void,
  accepts?: (code: unknown) => code is string,
): unknown {
  if (err instanceof WebAssembly.RuntimeError) {
    trapExports.set(err, exportName);
    poison(err);
    return new GwenWasmPanicError(exportName, err);
  }
  if (err instanceof Error) {
    const code: unknown = "code" in err ? err.code : undefined;
    if (isCoreWasmErrorCode(code)) {
      return new GwenWasmError(code, err.message, exportName, err);
    }
    if (accepts !== undefined && accepts(code)) {
      return new GwenWasmError(code, err.message, exportName, err);
    }
  }
  return err;
}

export const bridgePoisoners = new WeakMap<object, (cause: WebAssembly.RuntimeError) => void>();

/**
 * Mark a core bridge poisoned after a trap that never passed through
 * {@link toGwenWasmError}. Frame loop only. Not a public bridge method.
 */
export function poisonWasmBridge(bridge: object, cause: WebAssembly.RuntimeError): void {
  bridgePoisoners.get(bridge)?.(cause);
}

/**
 * Panic on a bridge that did not trap.
 * {@link GwenWasmPanicError} builds `.message` from `cause.message`, so the
 * carrier holds the shared-instance sentence. `.cause` is then the original trap.
 */
export class SharedInstancePanicError extends GwenWasmPanicError {
  override readonly cause: WebAssembly.RuntimeError;

  constructor(exportName: string | undefined, origin: WebAssembly.RuntimeError) {
    const what = `WASM instance shared with another engine trapped in "${exportName}"; this engine can no longer run.`;
    super(exportName, new WebAssembly.RuntimeError(what));
    this.cause = origin;
    this.message = what;
  }
}
