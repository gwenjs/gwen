/**
 * The wasm glue loads with `import()` on every thread.
 *
 * No module source is built from the glue URL, so a hostile `jsUrl` cannot run code
 * and the page needs no `blob:` entry in its CSP.
 */

import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GwenError } from "@gwenjs/schema";
import { WasmBridgeImpl } from "../../src/bridge/wasm-bridge";
import { CoreErrorCodes } from "../../src/engine/engine-errors.js";

const MINIMAL_WASM_URL = `data:application/wasm;base64,${Buffer.from(
  "0061736d010000000105016000017f03020100071b01176777656e5f706c7567696e5f6170695f76657273696f6e00000a0901070041e890fa000b",
  "hex",
).toString("base64")}`;

const BRIDGE_SOURCE = fileURLToPath(new URL("../../src/bridge/wasm-loader.ts", import.meta.url));
const GLUE_URL = "https://gwenjs.github.io/gwen/api/errors#core-wasm-load-error";
const GLUE_SEE = `See ${GLUE_URL} (CORE:WASM_LOAD_ERROR)`;
const CAPACITY_URL = "https://gwenjs.github.io/gwen/api/errors#core-wasm-capacity-exhausted";
const CAPACITY_SEE = `See ${CAPACITY_URL} (CORE:WASM_CAPACITY_EXHAUSTED)`;
const SOURCES = [
  "wasm-bridge.ts",
  "wasm-loader.ts",
  "wasm-instance-provider.ts",
  "wasm-module-cache.ts",
] as const;

describe("loadWasmGlue", () => {
  it("source builds no module source", () => {
    const source = readFileSync(BRIDGE_SOURCE, "utf8");

    expect(source).not.toContain("new Blob(");
    expect(source).not.toContain('createElement("script")');
    expect(source).not.toContain("createObjectURL");
    expect(source).not.toContain("__gwenGlue_");
  });

  it("init rejects with CORE:WASM_LOAD_ERROR when the glue URL does not load", async () => {
    const jsUrl = pathToFileURL("/nonexistent/gwen_core.js").href;
    const bridge = new WasmBridgeImpl();
    let caught: unknown;

    try {
      await bridge.init("light", { jsUrl, wasmUrl: MINIMAL_WASM_URL });
    } catch (err: unknown) {
      caught = err;
    } finally {
      bridge._reset();
    }

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) return;
    expect(caught.code).toBe(CoreErrorCodes.WASM_LOAD_ERROR);
    expect(caught.message).toBe(`[initWasm()] Unable to load WASM glue: ${jsUrl}.\n${GLUE_SEE}`);
    expect(caught.cause).toBeInstanceOf(Error);
  });

  it("a relative jsUrl with no location rejects with CORE:WASM_LOAD_ERROR", async () => {
    const jsUrl = "relative/gwen_core.js";
    // No `location`: the loader uses `jsUrl` as its own base, and `new URL(jsUrl, jsUrl)` throws.
    const hadLocation = Reflect.has(globalThis, "location");
    const previousLocation = Reflect.get(globalThis, "location");
    if (hadLocation) Reflect.deleteProperty(globalThis, "location");

    const bridge = new WasmBridgeImpl();
    let caught: unknown;

    try {
      await bridge.init("light", { jsUrl, wasmUrl: MINIMAL_WASM_URL });
    } catch (err: unknown) {
      caught = err;
    } finally {
      bridge._reset();
      if (hadLocation) Reflect.set(globalThis, "location", previousLocation);
    }

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) return;
    expect(caught.code).toBe(CoreErrorCodes.WASM_LOAD_ERROR);
    expect(caught.message).toBe(`[initWasm()] Unable to load WASM glue: ${jsUrl}.\n${GLUE_SEE}`);
    expect(caught.cause).toBeInstanceOf(TypeError);
  });

  it("a location whose href is not a string is coerced into the base of a relative jsUrl", async () => {
    const jsUrl = "relative/gwen_core.js";
    // `new URL(jsUrl, base)` turns the URL object into a string: the glue resolves against it,
    // so the failure comes from `import()` of an http URL, not from the URL parser.
    const hadLocation = Reflect.has(globalThis, "location");
    const previousLocation = Reflect.get(globalThis, "location");
    Reflect.set(globalThis, "location", { href: new URL("http://127.0.0.1:9/") });

    const bridge = new WasmBridgeImpl();
    let caught: unknown;

    try {
      await bridge.init("light", { jsUrl, wasmUrl: MINIMAL_WASM_URL });
    } catch (err: unknown) {
      caught = err;
    } finally {
      bridge._reset();
      if (hadLocation) Reflect.set(globalThis, "location", previousLocation);
      else Reflect.deleteProperty(globalThis, "location");
    }

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) return;
    expect(caught.code).toBe(CoreErrorCodes.WASM_LOAD_ERROR);
    expect(caught.cause).toBeInstanceOf(Error);
    if (!(caught.cause instanceof Error)) return;
    expect(caught.cause.message).toContain(
      "Only URLs with a scheme in: file and data are supported",
    );
  });

  it("init wraps a plain glue init Error as CORE:WASM_LOAD_ERROR and keeps the cause", async () => {
    const rejected = new Error("glue init failed");
    Reflect.set(globalThis, "__gwenGlue_rejected", rejected);
    try {
      const caught = await catchThrowingGlue("throw globalThis.__gwenGlue_rejected;");
      expect(caught).toBeInstanceOf(GwenError);
      if (!(caught instanceof GwenError)) return;
      expect(caught.message).toBe(`[initWasm()] glue init failed.\n${GLUE_SEE}`);
      expect(caught.cause).toBe(rejected);
      expect(caught.code).toBe(CoreErrorCodes.WASM_LOAD_ERROR);
    } finally {
      Reflect.deleteProperty(globalThis, "__gwenGlue_rejected");
    }
  });
  it("init maps a non-Error glue failure to CORE:WASM_CAPACITY_EXHAUSTED, keeps the cause and sets docsUrl", async () => {
    const caught = await catchThrowingGlue("throw 'not-an-error';");
    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) return;
    expect(caught.message.split("\n")[0]).toBe(
      `[initWasm()] Cannot create another WASM instance (mode "auto", 0 live).`,
    );
    expect(caught.message.endsWith(`\n${CAPACITY_SEE}`)).toBe(true);
    expect(caught.cause).toBe("not-an-error");
    expect(caught.docsUrl).toBe(CAPACITY_URL);
    expect(caught.code).toBe(CoreErrorCodes.WASM_CAPACITY_EXHAUSTED);
  });

  it("no process.versions read in the bridge, the provider and the module cache", () => {
    const source = SOURCES.map((name) =>
      readFileSync(fileURLToPath(new URL(`../../src/bridge/${name}`, import.meta.url)), "utf8"),
    ).join("\n");
    expect(source).toContain("getWasmModule");
    expect(source).not.toContain("process.versions");
  });
});

function lightFactoryHref(): string {
  return pathToFileURL(
    fileURLToPath(new URL("../../wasm/light/gwen_core_factory.js", import.meta.url)),
  ).href;
}

function lightWasmDataUrl(): string {
  const wasmPath = fileURLToPath(new URL("../../wasm/light/gwen_core_bg.wasm", import.meta.url));
  return `data:application/wasm;base64,${readFileSync(wasmPath).toString("base64")}`;
}

/** A factory whose `initSync` throws. The contract matches the real light binary. */
function throwingFactorySource(body: string): string {
  return [
    `import { CONTRACT, wasmUrl } from ${JSON.stringify(lightFactoryHref())};`,
    "export { CONTRACT, wasmUrl };",
    "export function createGlue() {",
    "  return {",
    "    initSync() {",
    `      ${body}`,
    "    },",
    "    Engine: class Engine {},",
    "  };",
    "}",
    "",
  ].join("\n");
}

function catchThrowingGlue(body: string): Promise<unknown> {
  return catchGlue(throwingFactorySource(body), lightWasmDataUrl());
}

async function catchGlue(source: string, wasmUrl: string = MINIMAL_WASM_URL): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-glue-"));
  const bridge = new WasmBridgeImpl();
  try {
    const jsUrl = pathToFileURL(join(dir, "glue.mjs")).href;
    writeFileSync(fileURLToPath(jsUrl), source, "utf8");
    await bridge.init("light", { jsUrl, wasmUrl });
    return undefined;
  } catch (err: unknown) {
    return err;
  } finally {
    bridge.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
}
