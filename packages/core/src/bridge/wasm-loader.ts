import { GwenError } from "@gwenjs/schema";
import { CoreErrorCodes } from "../errors.generated";
import type {
  CoreVariant,
  InitWasmOptions,
  GwenCoreGlueFactoryModule,
} from "./wasm-bridge-types.js";
import { readMember } from "../utils/read-member.js";

// #region Module loading & initialization ─────────────────────────────────────

/**
 * Base URL for WASM artifacts (auto-resolved in browser, null in Node).
 *
 * Resolution strategy (in order):
 *  1. In browser: /wasm/ relative to current origin.
 *     @gwenjs/vite serves this via middleware (dev)
 *     and CLI copies it to dist/wasm/ (build).
 *  2. In Node (SSR/tests): null — without `glue`, initWasm() must receive an explicit URL.
 *
 * We avoid new URL('../wasm/', import.meta.url) because in Vite dev mode
 * it produces an @fs/.../.../engine-core/wasm path without trailing slash,
 * resulting in an invalid URL.
 */
export const _pkgWasmBase: string | null = (() => {
  // `location` is available in both browser main thread and Web Workers (self.location).
  // We no longer check `typeof window` so this also works in worker contexts.
  if (typeof location !== "undefined") {
    // Browser / Worker — artifacts always served from /wasm/ by Vite plugin
    return `${location.origin}/wasm/`;
  }
  return null;
})();

// InitWasmOptions — extracted to ./wasm-bridge-types.ts

/** `glue`, `jsUrl`, `wasmUrl`, `wasmBytes`, or `wasmModule` is an explicit source. */
export function hasSource(options: InitWasmOptions): boolean {
  return (
    options.glue !== undefined ||
    options.jsUrl !== undefined ||
    options.wasmUrl !== undefined ||
    options.wasmBytes !== undefined ||
    options.wasmModule !== undefined
  );
}

/** `URL.protocol`, or `""` when `url` has no scheme. A Node factory URL is `file:`. */
export function wasmUrlProtocol(url: string): string {
  const scheme = url.indexOf(":");
  if (scheme <= 0) return "";
  return url.slice(0, scheme + 1);
}

export function missingSource(variant: CoreVariant): GwenError {
  return new GwenError(
    CoreErrorCodes.WASM_LOAD_ERROR,
    `No WASM source for variant "${variant}": pass glue or jsUrl, and wasmBytes, wasmModule or wasmUrl. In Node, import createEngine from "@gwenjs/core/node".`,
    {
      composable: "initWasm",
      hint: __GWEN_DEV__
        ? 'In Node: setupGwen({ variant, glue, wasmBytes }) with glue = await import("@gwenjs/core/wasm/<variant>/factory").'
        : undefined,
    },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isGlueFactory(value: unknown): value is GwenCoreGlueFactoryModule {
  if (!isRecord(value)) return false;
  return typeof value.createGlue === "function";
}

/** Caller-supplied `glue`. A bad shape is `CORE:WASM_LOAD_ERROR`, not a TypeError. */
export function isProvidedGlue(value: unknown): value is GwenCoreGlueFactoryModule {
  if (isRecord(value) === false) return false;
  if (typeof value.createGlue !== "function") return false;
  if (typeof value.CONTRACT !== "object" || value.CONTRACT === null) return false;
  return value.wasmUrl instanceof URL;
}

/**
 * Load `gwen_core_factory.js` with `import()` on every thread.
 *
 * The same path runs on the main thread, in a worker, and in Node. The URL is
 * imported as a module. Nothing is built from that URL, so a page does not
 * need `blob:` in `script-src`.
 *
 * A URL that does not parse, or an `import()` that rejects, throws
 * {@link GwenError} `CORE:WASM_LOAD_ERROR`. The message names `jsUrl`.
 * A module with no `createGlue` function throws the same code and names the factory file.
 *
 * @param jsUrl Absolute or root-relative URL of `gwen_core_factory.js`.
 */
export async function loadGlueFactory(jsUrl: string): Promise<GwenCoreGlueFactoryModule> {
  // Resolve to an absolute URL. `globalThis.location` is available in both
  // the main thread (window.location) and module workers (self.location).
  // Node has no `location`, so the glue URL is its own base.
  const location: unknown = readMember(globalThis, "location");
  const href: unknown =
    (typeof location === "object" && location !== null) || typeof location === "function"
      ? readMember(location, "href")
      : undefined;
  let absoluteUrl: string;
  try {
    // `new URL` coerces a base that is not a string, as it did when the base was read as `location?.href`.
    const base = href === undefined || href === null ? jsUrl : String(href);
    absoluteUrl = new URL(jsUrl, base).href;
  } catch (cause) {
    throw new GwenError(CoreErrorCodes.WASM_LOAD_ERROR, `Unable to load WASM glue: ${jsUrl}.`, {
      composable: "initWasm",
      cause,
    });
  }

  let factory: unknown;
  try {
    factory = await import(/* @vite-ignore */ absoluteUrl);
  } catch (cause) {
    throw new GwenError(CoreErrorCodes.WASM_LOAD_ERROR, `Unable to load WASM glue: ${jsUrl}.`, {
      composable: "initWasm",
      cause,
    });
  }

  if (!isGlueFactory(factory)) {
    throw new GwenError(
      CoreErrorCodes.WASM_LOAD_ERROR,
      `jsUrl must point at gwen_core_factory.js, got ${jsUrl}.`,
      { composable: "initWasm" },
    );
  }
  return factory;
}

// #endregion
