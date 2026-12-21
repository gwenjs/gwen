// `core-wasm-errors` is an alias of `bundleOf`: the source of core `error-classes/wasm.ts`.
import { isCoreWasmErrorCode } from "core-wasm-errors";

export const known = isCoreWasmErrorCode;
