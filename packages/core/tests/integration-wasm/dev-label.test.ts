/**
 * The dev label names the build the bridge received. It holds no list of builds. Real WASM, Node.
 * The label exists in development only: the prod project skips the test.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import * as light from "@gwenjs/core/wasm/light/factory";
import * as physics2d from "@gwenjs/core/wasm/physics2d/factory";
import * as physics3d from "@gwenjs/core/wasm/physics3d/factory";
import { expect, it } from "vitest";

import { WasmBridgeImpl } from "../../src/engine/wasm-bridge.js";
import type { CoreVariant, GwenCoreGlueFactoryModule } from "../../src/engine/wasm-bridge-types.js";

const VARIANTS = ["light", "physics2d", "physics3d"] as const;
const GLUE = { light, physics2d, physics3d } as const;
const realLog = console.log;

function isGlueModule(value: unknown): value is GwenCoreGlueFactoryModule {
  if (typeof value !== "object" || value === null) return false;
  if (!("createGlue" in value) || typeof value.createGlue !== "function") return false;
  if (!("CONTRACT" in value) || typeof value.CONTRACT !== "object" || value.CONTRACT === null) {
    return false;
  }
  return "wasmUrl" in value && value.wasmUrl instanceof URL;
}

function openGlue(value: unknown): GwenCoreGlueFactoryModule {
  if (!isGlueModule(value)) throw new Error("factory module is missing createGlue or CONTRACT");
  return value;
}

function dataUrl(variant: CoreVariant): string {
  const wasmPath = fileURLToPath(
    new URL(`../../wasm/${variant}/gwen_core_bg.wasm`, import.meta.url),
  );
  return `data:application/wasm;base64,${readFileSync(wasmPath).toString("base64")}`;
}

/** The lines `console.log` received while `bridge` booted `variant`. */
async function bootLines(variant: (typeof VARIANTS)[number]): Promise<string[]> {
  const lines: string[] = [];
  const bridge = new WasmBridgeImpl();
  try {
    console.log = function capture(...args: unknown[]): void {
      lines.push(args.map(String).join(" "));
    };
    await bridge.init(variant, {
      glue: openGlue(GLUE[variant]),
      wasmUrl: dataUrl(variant),
      maxEntities: 16,
    });
  } finally {
    console.log = realLog;
    bridge.dispose();
  }
  return lines;
}

it("the dev label prints the build name it received", async (ctx) => {
  if (!__GWEN_DEV__) {
    ctx.skip();
    return;
  }
  const printed: Record<string, string[]> = {};
  for (const variant of VARIANTS) {
    printed[variant] = (await bootLines(variant)).filter((line) => line.startsWith("[GWEN]"));
  }
  expect(printed).toEqual({
    light: ["[GWEN] WASM core loaded — light variant active"],
    physics2d: ["[GWEN] WASM core loaded — physics2d variant active"],
    physics3d: ["[GWEN] WASM core loaded — physics3d variant active"],
  });
  const source = readFileSync(
    fileURLToPath(new URL("../../src/bridge/wasm-bridge.ts", import.meta.url)),
    "utf8",
  );
  expect(source).not.toContain('"Physics2D"');
  expect(source).not.toContain('"Physics3D"');
});
