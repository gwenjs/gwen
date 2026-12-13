import { GwenError } from "@gwenjs/schema";
import { CoreErrorCodes } from "../errors.generated.js";
import type { WasmModuleOptions } from "./engine-types.js";

/** Quoted for a URL. Bytes and a precompiled module stay unquoted. */
export function sourceLabel<Exports extends WebAssembly.Exports>(
  options: WasmModuleOptions<Exports>,
): string {
  if (options.url !== undefined) return `"${String(options.url)}"`;
  if (options.bytes !== undefined) return `bytes (${options.bytes.byteLength} bytes)`;
  if (options.module !== undefined) return "a precompiled module";
  return String(options.url);
}

export function wasmMaxBytesError(value: number): GwenError {
  return new GwenError(
    CoreErrorCodes.WASM_LOAD_ERROR,
    `maxBytes must be a positive integer; got ${String(value)}.`,
    { composable: "engine.loadWasmModule" },
  );
}

export function wasmByteCapError(name: string, cap: number, size: number | undefined): GwenError {
  const what =
    size === undefined
      ? `Module "${name}" is more than ${cap} bytes, over the ${cap}-byte cap (maxBytes).`
      : `Module "${name}" is ${size} bytes, over the ${cap}-byte cap (maxBytes).`;
  return new GwenError(CoreErrorCodes.WASM_LOAD_ERROR, what, {
    composable: "engine.loadWasmModule",
    hint: __GWEN_DEV__
      ? "Pass a larger maxBytes for a module you trust, or refuse the upload."
      : undefined,
  });
}

function declaredContentLength(response: Response): number | undefined {
  const header = response.headers.get("content-length");
  if (header === null) return undefined;
  const length = Number(header);
  if (!Number.isInteger(length) || length < 0) return undefined;
  return length;
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // A cancel rejection must not replace the cap error.
  }
}

async function readBodyWithinCap(
  response: Response,
  cap: number,
  name: string,
): Promise<ArrayBuffer> {
  const body = response.body;
  if (body === null) {
    const buffered = await response.arrayBuffer();
    if (buffered.byteLength > cap) {
      throw wasmByteCapError(name, cap, buffered.byteLength);
    }
    return buffered;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let next = await reader.read();
  while (!next.done) {
    const piece = next.value;
    total += piece.byteLength;
    if (total > cap) {
      try {
        await reader.cancel();
      } catch {
        // A cancel rejection must not replace the cap error.
      }
      throw wasmByteCapError(name, cap, undefined);
    }
    chunks.push(piece);
    next = await reader.read();
  }
  reader.releaseLock();
  const buffer = new ArrayBuffer(total);
  const out = new Uint8Array(buffer);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return buffer;
}

async function bytesWithinCap(response: Response, cap: number, name: string): Promise<ArrayBuffer> {
  const declared = declaredContentLength(response);
  if (declared !== undefined && declared > cap) {
    await cancelBody(response);
    throw wasmByteCapError(name, cap, declared);
  }
  return readBodyWithinCap(response, cap, name);
}

export async function fetchBytes<Exports extends WebAssembly.Exports>(
  options: WasmModuleOptions<Exports>,
  cap: number,
): Promise<ArrayBuffer> {
  const url = options.url;
  // The count check guarantees a url. `String` only fills the type hole.
  const target = url instanceof URL ? url.toString() : typeof url === "string" ? url : String(url);
  const response = await fetch(target);
  if (!response.ok) {
    throw new GwenError(
      CoreErrorCodes.WASM_LOAD_ERROR,
      `Fetch of WASM module "${options.name}" from ${sourceLabel(options)} failed with status ${response.status} ${response.statusText}.`,
      { composable: "engine.loadWasmModule" },
    );
  }
  return bytesWithinCap(response, cap, options.name);
}
