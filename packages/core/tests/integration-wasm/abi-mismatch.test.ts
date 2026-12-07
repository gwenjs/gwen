/**
 * Core ABI check (#712). Real WASM, through `init`, before any instance.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { GwenError } from "@gwenjs/schema";
import * as light from "@gwenjs/core/wasm/light/factory";
import * as physics2d from "@gwenjs/core/wasm/physics2d/factory";
import * as physics3d from "@gwenjs/core/wasm/physics3d/factory";
import { expect, it } from "vitest";

import { GwenCoreAbiError } from "../../src/engine/engine-errors.js";
import { createEngine } from "../../src/node.js";
import type { GwenEngine } from "../../src/engine/engine-types.js";
import { WasmBridgeImpl } from "../../src/engine/wasm-bridge.js";
import type { CoreVariant, GwenCoreGlueFactoryModule } from "../../src/engine/wasm-bridge-types.js";

const originalInstantiate = WebAssembly.instantiate;
const OriginalInstance = WebAssembly.Instance;

interface Variant {
  readonly name: CoreVariant;
  readonly glue: GwenCoreGlueFactoryModule;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

function isGlue(value: unknown): value is GwenCoreGlueFactoryModule {
  if (typeof value !== "object" || value === null) return false;
  if (!("createGlue" in value) || typeof value.createGlue !== "function") return false;
  if (!("CONTRACT" in value) || typeof value.CONTRACT !== "object" || value.CONTRACT === null) {
    return false;
  }
  return "wasmUrl" in value && value.wasmUrl instanceof URL;
}

function openGlue(value: unknown): GwenCoreGlueFactoryModule {
  if (!isGlue(value)) throw new Error("factory module is missing createGlue, CONTRACT, or wasmUrl");
  return value;
}

function readWasm(variant: CoreVariant): Uint8Array<ArrayBuffer> {
  const wasmPath = fileURLToPath(
    new URL(`../../wasm/${variant}/gwen_core_bg.wasm`, import.meta.url),
  );
  const file = readFileSync(wasmPath);
  const bytes = new Uint8Array(file.byteLength);
  bytes.set(file);
  return bytes;
}

const VARIANTS: readonly Variant[] = [
  { name: "light", glue: openGlue(light), bytes: readWasm("light") },
  { name: "physics2d", glue: openGlue(physics2d), bytes: readWasm("physics2d") },
  { name: "physics3d", glue: openGlue(physics3d), bytes: readWasm("physics3d") },
];

function indexOfBytes(bytes: Uint8Array, needle: Uint8Array): number {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).indexOf(Buffer.from(needle));
}

/** One `gwen.fingerprint` section. Its size and name LEB are one byte on the shipped binaries. */
function fingerprintSpan(bytes: Uint8Array): { start: number; end: number; text: string } {
  const name = new TextEncoder().encode("gwen.fingerprint");
  const nameAt = indexOfBytes(bytes, name);
  const size = bytes[nameAt - 2];
  if (
    nameAt < 3 ||
    bytes[nameAt - 3] !== 0 ||
    bytes[nameAt - 1] !== name.length ||
    size === undefined ||
    size > 127
  ) {
    throw new Error("fingerprint section is not a one-byte custom section");
  }
  const end = nameAt - 1 + size;
  return {
    start: nameAt - 3,
    end,
    text: new TextDecoder().decode(bytes.subarray(nameAt + name.length, end)),
  };
}

function withoutSection(bytes: Uint8Array, name: string): Uint8Array<ArrayBuffer> {
  if (name !== "gwen.fingerprint") throw new Error(`unsupported section ${name}`);
  const span = fingerprintSpan(bytes);
  const out = new Uint8Array(bytes.length - (span.end - span.start));
  out.set(bytes.subarray(0, span.start), 0);
  out.set(bytes.subarray(span.end), span.start);
  return out;
}

function duplicateSection(bytes: Uint8Array, name: string): Uint8Array<ArrayBuffer> {
  if (name !== "gwen.fingerprint") throw new Error(`unsupported section ${name}`);
  const span = fingerprintSpan(bytes);
  const out = new Uint8Array(bytes.length + (span.end - span.start));
  out.set(bytes, 0);
  out.set(bytes.subarray(span.start, span.end), bytes.length);
  return out;
}

function fingerprintText(bytes: Uint8Array): string {
  return fingerprintSpan(bytes).text;
}

function replaceFingerprint(bytes: Uint8Array, text: string): Uint8Array<ArrayBuffer> {
  const span = fingerprintSpan(bytes);
  const next = new TextEncoder().encode(text);
  const sizeAt = span.start + 1;
  const bodyAt = sizeAt + 2 + "gwen.fingerprint".length;
  const payload = (bytes[sizeAt] ?? 0) + (next.length - new TextEncoder().encode(span.text).length);
  if (payload > 127) throw new Error("fingerprint section grew past one byte");
  const out = new Uint8Array(bytes.length - (span.end - bodyAt) + next.length);
  out.set(bytes.subarray(0, sizeAt), 0);
  out[sizeAt] = payload;
  out.set(bytes.subarray(sizeAt + 1, bodyAt), sizeAt + 1);
  out.set(next, bodyAt);
  out.set(bytes.subarray(span.end), bodyAt + next.length);
  return out;
}

function withAbi(text: string, raw: string): string {
  let replaced = false;
  const fields = text.split(";").map((field) => {
    if (replaced || !field.startsWith("abi=")) return field;
    replaced = true;
    return `abi=${raw}`;
  });
  if (!replaced) throw new Error("no abi field");
  return fields.join(";");
}

function withFingerprint(
  glue: GwenCoreGlueFactoryModule,
  fingerprint: string,
): GwenCoreGlueFactoryModule {
  return {
    createGlue: () => glue.createGlue(),
    wasmUrl: glue.wasmUrl,
    CONTRACT: { ...glue.CONTRACT, fingerprint },
  };
}

async function counted(run: () => Promise<void>): Promise<unknown> {
  let calls = 0;
  WebAssembly.instantiate = new Proxy(originalInstantiate, {
    apply(target, thisArg, argArray) {
      calls += 1;
      return Reflect.apply(target, thisArg, argArray);
    },
  });
  class CountingInstance extends OriginalInstance {
    constructor(module: WebAssembly.Module, importObject?: WebAssembly.Imports) {
      calls += 1;
      if (importObject === undefined) {
        super(module);
        return;
      }
      super(module, importObject);
    }
  }
  WebAssembly.Instance = CountingInstance;
  try {
    try {
      await run();
      return "ok";
    } catch (error: unknown) {
      expect(calls).toBe(0);
      return error;
    }
  } finally {
    WebAssembly.instantiate = originalInstantiate;
    WebAssembly.Instance = OriginalInstance;
  }
}

function expectAbi(error: unknown, actual: number | null): void {
  expect(error).toBeInstanceOf(GwenError);
  if (!(error instanceof GwenError)) throw new Error("init did not throw");
  expect(error.code).toBe("CORE:WASM_ABI_MISMATCH");
  expect(error).toBeInstanceOf(GwenCoreAbiError);
  expect(Reflect.get(error, "expected")).toBe(2);
  expect(Reflect.get(error, "actual")).toBe(actual);
  expect(error.message).toContain(actual === null ? "null" : String(actual));
  expect(error.message).toContain("2");
}

async function boot(
  variant: Variant,
  glue: GwenCoreGlueFactoryModule,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<WasmBridgeImpl> {
  const bridge = new WasmBridgeImpl();
  await bridge.init(variant.name, {
    glue,
    wasmBytes: bytes,
    maxEntities: 32,
    wasmInstance: "shared",
  });
  return bridge;
}

async function rejectThenReload(variant: Variant, raw: string): Promise<void> {
  const text = withAbi(fingerprintText(variant.bytes), raw);
  const bytes = replaceFingerprint(variant.bytes, text);
  const bridge = new WasmBridgeImpl();
  try {
    const error = await counted(() =>
      bridge.init(variant.name, {
        glue: withFingerprint(variant.glue, text),
        wasmBytes: bytes,
        maxEntities: 32,
        wasmInstance: "shared",
      }),
    );
    expectAbi(error, Number(raw));
    await bridge.init(variant.name, {
      glue: variant.glue,
      wasmBytes: variant.bytes,
      maxEntities: 32,
      wasmInstance: "shared",
    });
    bridge.createEntity();
    expect(bridge.countEntities()).toBe(1);
  } finally {
    bridge.dispose();
  }
}

async function rejectBytes(
  variant: Variant,
  bytes: Uint8Array<ArrayBuffer>,
  glue: GwenCoreGlueFactoryModule,
  actual: number | null,
): Promise<void> {
  const bridge = new WasmBridgeImpl();
  try {
    expectAbi(
      await counted(() =>
        bridge.init(variant.name, {
          glue,
          wasmBytes: bytes,
          maxEntities: 32,
          wasmInstance: "shared",
        }),
      ),
      actual,
    );
  } finally {
    bridge.dispose();
  }
}

it("each shipped binary loads through init and steps", async () => {
  expect(typeof GwenCoreAbiError).toBe("function");
  for (const variant of VARIANTS) {
    const bridge = new WasmBridgeImpl();
    let engine: GwenEngine | undefined;
    try {
      await bridge.init(variant.name, {
        glue: variant.glue,
        wasmBytes: variant.bytes,
        maxEntities: 32,
        wasmInstance: "shared",
      });
      engine = await createEngine({
        variant: variant.name,
        maxEntities: 32,
        _bridge: bridge,
      });
      const id = bridge.createEntity();
      await engine.startExternal();
      await engine.advance(1 / 60);
      expect(engine.frameCount).toBe(1);
      await bridge.init(variant.name);
      expect(bridge.isAlive(id.index, id.generation)).toBe(true);
      expect(engine.frameCount).toBe(1);
    } finally {
      await engine?.stop();
      bridge.dispose();
    }
  }
}, 120_000);

function lightVariant(): Variant {
  const found = VARIANTS[0];
  if (found === undefined) throw new Error("missing light");
  return found;
}

function dropAbi(text: string): string {
  return text
    .split(";")
    .filter((field) => !field.startsWith("abi="))
    .join(";");
}

async function rejectText(
  variant: Variant,
  text: string,
  glueText: string,
  actual: number | null,
): Promise<void> {
  await rejectBytes(
    variant,
    replaceFingerprint(variant.bytes, text),
    withFingerprint(variant.glue, glueText),
    actual,
  );
}

async function loads(variant: Variant, text: string): Promise<void> {
  const bridge = await boot(
    variant,
    withFingerprint(variant.glue, text),
    replaceFingerprint(variant.bytes, text),
  );
  try {
    bridge.createEntity();
    expect(bridge.countEntities()).toBe(1);
  } finally {
    bridge.dispose();
  }
}

async function numbers(variant: Variant): Promise<void> {
  const text = fingerprintText(variant.bytes);
  const changed = withAbi(text, "3");
  const bytes = replaceFingerprint(variant.bytes, changed);
  await rejectBytes(variant, bytes, withFingerprint(variant.glue, `${changed};other`), 3);
  await rejectBytes(
    variant,
    bytes,
    {
      createGlue: () => variant.glue.createGlue(),
      wasmUrl: variant.glue.wasmUrl,
      CONTRACT: {
        ...variant.glue.CONTRACT,
        fingerprint: changed,
        buildId: `${variant.glue.CONTRACT.buildId}ff`,
      },
    },
    3,
  );
  await rejectText(variant, withAbi(text, "0"), withAbi(text, "0"), 0);
  await rejectText(variant, withAbi(text, "4294967295"), withAbi(text, "4294967295"), 4294967295);
  await loads(variant, withAbi(text, "02"));
  await loads(variant, `xabi=3;${text}`);
}

async function missing(variant: Variant): Promise<void> {
  const text = fingerprintText(variant.bytes);
  const dropped = dropAbi(text);
  await rejectBytes(variant, withoutSection(variant.bytes, "gwen.fingerprint"), variant.glue, null);
  await rejectBytes(
    variant,
    duplicateSection(variant.bytes, "gwen.fingerprint"),
    variant.glue,
    null,
  );
  for (const next of [
    dropped,
    withAbi(text, ""),
    `${dropped};abi=`,
    withAbi(text, "2x"),
    withAbi(text, "2.0"),
    withAbi(text, "4294967296"),
    `${text};abi=2`,
  ]) {
    await rejectText(variant, next, next, null);
  }
}

it("abi=3 and abi=1 are rejected with CORE:WASM_ABI_MISMATCH and the bridge reloads", async () => {
  const light = lightVariant();
  await rejectThenReload(light, "3");
  await rejectThenReload(light, "1");
}, 120_000);

it("the error carries expected 2 and actual 3 in the message, also when the glue differs; 0, u32 max and 02 parse", async () => {
  await numbers(lightVariant());
}, 120_000);

it("a missing, malformed, out of range or repeated abi gives actual null", async () => {
  await missing(lightVariant());
}, 120_000);

it("the check holds for light, physics2d and physics3d", async () => {
  for (const variant of VARIANTS) {
    await rejectThenReload(variant, "3");
    await rejectThenReload(variant, "1");
    await numbers(variant);
    await missing(variant);
  }
}, 180_000);
