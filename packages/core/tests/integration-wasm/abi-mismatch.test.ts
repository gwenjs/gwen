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

function readLeb(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let pos = offset;
  for (;;) {
    const byte = bytes[pos];
    if (byte === undefined) throw new Error("wasm LEB128 ran past the binary");
    pos += 1;
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return { value, next: pos };
    shift += 7;
  }
}

interface WasmSlice {
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

function wasmSlices(bytes: Uint8Array): WasmSlice[] {
  if (
    bytes.length < 8 ||
    bytes[0] !== 0x00 ||
    bytes[1] !== 0x61 ||
    bytes[2] !== 0x73 ||
    bytes[3] !== 0x6d
  ) {
    throw new Error("not a wasm binary");
  }
  const slices: WasmSlice[] = [];
  let offset = 8;
  const decoder = new TextDecoder();
  while (offset < bytes.length) {
    const id = bytes[offset];
    if (id === undefined) break;
    const size = readLeb(bytes, offset + 1);
    const end = size.next + size.value;
    if (end > bytes.length) throw new Error("wasm section exceeds the binary");
    let name = "";
    if (id === 0) {
      const nameLen = readLeb(bytes, size.next);
      name = decoder.decode(bytes.subarray(nameLen.next, nameLen.next + nameLen.value));
    }
    slices.push({ name, start: offset, end });
    offset = end;
  }
  if (offset !== bytes.length) throw new Error("wasm section walk stopped early");
  return slices;
}

function encodeLeb(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  do {
    const more = rest > 0x7f;
    out.push((rest & 0x7f) | (more ? 0x80 : 0));
    rest = Math.floor(rest / 128);
  } while (rest > 0);
  return out;
}

function repack(bytes: Uint8Array, slices: readonly WasmSlice[]): Uint8Array<ArrayBuffer> {
  let length = 8;
  for (const slice of slices) length += slice.end - slice.start;
  const out = new Uint8Array(length);
  out.set(bytes.subarray(0, 8), 0);
  let cursor = 8;
  for (const slice of slices) {
    out.set(bytes.subarray(slice.start, slice.end), cursor);
    cursor += slice.end - slice.start;
  }
  return out;
}

function withoutSection(bytes: Uint8Array, name: string): Uint8Array<ArrayBuffer> {
  return repack(
    bytes,
    wasmSlices(bytes).filter((slice) => slice.name !== name),
  );
}

function duplicateSection(bytes: Uint8Array, name: string): Uint8Array<ArrayBuffer> {
  const slices = wasmSlices(bytes);
  const found = slices.find((slice) => slice.name === name);
  if (found === undefined) throw new Error(`missing ${name}`);
  return repack(bytes, [...slices, found]);
}

function fingerprintText(bytes: Uint8Array): string {
  const slice = wasmSlices(bytes).find((item) => item.name === "gwen.fingerprint");
  if (slice === undefined) throw new Error("missing gwen.fingerprint");
  const size = readLeb(bytes, slice.start + 1);
  const nameLen = readLeb(bytes, size.next);
  return new TextDecoder().decode(bytes.subarray(nameLen.next + nameLen.value, slice.end));
}

function replaceFingerprint(bytes: Uint8Array, text: string): Uint8Array<ArrayBuffer> {
  const slices = wasmSlices(bytes);
  const found = slices.find((slice) => slice.name === "gwen.fingerprint");
  if (found === undefined) throw new Error("missing gwen.fingerprint");
  const name = new TextEncoder().encode("gwen.fingerprint");
  const body = new TextEncoder().encode(text);
  const payload = encodeLeb(name.length).concat(Array.from(name), Array.from(body));
  const section = new Uint8Array([0, ...encodeLeb(payload.length), ...payload]);
  let length = 8;
  for (const slice of slices) {
    length += slice === found ? section.length : slice.end - slice.start;
  }
  const out = new Uint8Array(length);
  out.set(bytes.subarray(0, 8), 0);
  let cursor = 8;
  for (const slice of slices) {
    if (slice === found) {
      out.set(section, cursor);
      cursor += section.length;
    } else {
      out.set(bytes.subarray(slice.start, slice.end), cursor);
      cursor += slice.end - slice.start;
    }
  }
  const written = new TextDecoder().decode(
    WebAssembly.Module.customSections(new WebAssembly.Module(out), "gwen.fingerprint")[0],
  );
  if (written !== text) throw new Error("rewritten gwen.fingerprint does not match");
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

it("abi=3 and abi=1 are rejected with CORE:WASM_ABI_MISMATCH and the bridge reloads", async () => {
  const light = VARIANTS[0];
  if (light === undefined) throw new Error("missing light");
  await rejectThenReload(light, "3");
  await rejectThenReload(light, "1");
}, 120_000);

it("the error carries expected 2 and actual 3 in the message, also when the glue differs; 0, u32 max and 02 parse", async () => {
  const light = VARIANTS[0];
  if (light === undefined) throw new Error("missing light");
  const text = withAbi(fingerprintText(light.bytes), "3");
  const bytes = replaceFingerprint(light.bytes, text);
  await rejectBytes(light, bytes, withFingerprint(light.glue, `${text};other`), 3);
  await rejectBytes(
    light,
    bytes,
    {
      createGlue: () => light.glue.createGlue(),
      wasmUrl: light.glue.wasmUrl,
      CONTRACT: {
        ...light.glue.CONTRACT,
        fingerprint: text,
        buildId: `${light.glue.CONTRACT.buildId}ff`,
      },
    },
    3,
  );
  await rejectBytes(
    light,
    replaceFingerprint(light.bytes, withAbi(fingerprintText(light.bytes), "0")),
    withFingerprint(light.glue, withAbi(fingerprintText(light.bytes), "0")),
    0,
  );
  const max = "4294967295";
  await rejectBytes(
    light,
    replaceFingerprint(light.bytes, withAbi(fingerprintText(light.bytes), max)),
    withFingerprint(light.glue, withAbi(fingerprintText(light.bytes), max)),
    4294967295,
  );
  const padded = withAbi(fingerprintText(light.bytes), "02");
  const bridge = await boot(
    light,
    withFingerprint(light.glue, padded),
    replaceFingerprint(light.bytes, padded),
  );
  try {
    bridge.createEntity();
    expect(bridge.countEntities()).toBe(1);
  } finally {
    bridge.dispose();
  }
  const prefixed = `xabi=3;${fingerprintText(light.bytes)}`;
  const kept = await boot(
    light,
    withFingerprint(light.glue, prefixed),
    replaceFingerprint(light.bytes, prefixed),
  );
  try {
    kept.createEntity();
    expect(kept.countEntities()).toBe(1);
  } finally {
    kept.dispose();
  }
}, 120_000);

it("a missing, malformed, out of range or repeated abi gives actual null", async () => {
  const light = VARIANTS[0];
  if (light === undefined) throw new Error("missing light");
  const text = fingerprintText(light.bytes);
  const cases: readonly { bytes: Uint8Array<ArrayBuffer>; glue: GwenCoreGlueFactoryModule }[] = [
    { bytes: withoutSection(light.bytes, "gwen.fingerprint"), glue: light.glue },
    { bytes: duplicateSection(light.bytes, "gwen.fingerprint"), glue: light.glue },
    {
      bytes: replaceFingerprint(
        light.bytes,
        text
          .split(";")
          .filter((field) => !field.startsWith("abi="))
          .join(";"),
      ),
      glue: withFingerprint(
        light.glue,
        text
          .split(";")
          .filter((field) => !field.startsWith("abi="))
          .join(";"),
      ),
    },
    {
      bytes: replaceFingerprint(light.bytes, withAbi(text, "")),
      glue: withFingerprint(light.glue, withAbi(text, "")),
    },
    {
      bytes: replaceFingerprint(
        light.bytes,
        `${text
          .split(";")
          .filter((field) => !field.startsWith("abi="))
          .join(";")};abi=`,
      ),
      glue: withFingerprint(
        light.glue,
        `${text
          .split(";")
          .filter((field) => !field.startsWith("abi="))
          .join(";")};abi=`,
      ),
    },
    {
      bytes: replaceFingerprint(light.bytes, withAbi(text, "2x")),
      glue: withFingerprint(light.glue, withAbi(text, "2x")),
    },
    {
      bytes: replaceFingerprint(light.bytes, withAbi(text, "2.0")),
      glue: withFingerprint(light.glue, withAbi(text, "2.0")),
    },
    {
      bytes: replaceFingerprint(light.bytes, withAbi(text, "4294967296")),
      glue: withFingerprint(light.glue, withAbi(text, "4294967296")),
    },
    {
      bytes: replaceFingerprint(light.bytes, `${text};abi=2`),
      glue: withFingerprint(light.glue, `${text};abi=2`),
    },
  ];
  for (const item of cases) {
    await rejectBytes(light, item.bytes, item.glue, null);
  }
}, 120_000);

it("the check holds for light, physics2d and physics3d", async () => {
  for (const variant of VARIANTS) {
    await rejectThenReload(variant, "3");
    await rejectThenReload(variant, "1");
    const text = withAbi(fingerprintText(variant.bytes), "3");
    await rejectBytes(variant, replaceFingerprint(variant.bytes, text), variant.glue, 3);
    await rejectBytes(
      variant,
      withoutSection(variant.bytes, "gwen.fingerprint"),
      variant.glue,
      null,
    );
    await rejectBytes(
      variant,
      replaceFingerprint(variant.bytes, withAbi(fingerprintText(variant.bytes), "2x")),
      withFingerprint(variant.glue, withAbi(fingerprintText(variant.bytes), "2x")),
      null,
    );
    await rejectBytes(
      variant,
      replaceFingerprint(variant.bytes, withAbi(fingerprintText(variant.bytes), "0")),
      withFingerprint(variant.glue, withAbi(fingerprintText(variant.bytes), "0")),
      0,
    );
    const padded = withAbi(fingerprintText(variant.bytes), "02");
    const bridge = await boot(
      variant,
      withFingerprint(variant.glue, padded),
      replaceFingerprint(variant.bytes, padded),
    );
    try {
      bridge.createEntity();
      expect(bridge.countEntities()).toBe(1);
    } finally {
      bridge.dispose();
    }
  }
}, 180_000);
