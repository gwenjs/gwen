import path from "node:path";
import { describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";
import type { CoreVariant } from "../../src/engine/wasm-bridge-types.js";
import * as entry from "../../src/testing.js";

const ABSENT = "absent" as CoreVariant;
const WASM_DIR = `${path.sep}wasm${path.sep}`;

function firstLine(message: string): string {
  return message.split("\n")[0] ?? "";
}

function captured(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("wasm artefact lookups for a missing artefact", () => {
  it("wasmArtifactPath throws WASM_LOAD_ERROR for an absent file", () => {
    expect(typeof entry.wasmArtifactPath).toBe("function");
    const error = captured(() => entry.wasmArtifactPath("light", "absent.wasm"));
    expect(error).toBeInstanceOf(GwenError);
    if (!(error instanceof GwenError)) return;
    expect(error.code).toBe("CORE:WASM_LOAD_ERROR");
    const expectedTail = `${WASM_DIR}light${path.sep}absent.wasm. Run pnpm build:wasm.`;
    expect(error.message).toContain('WASM artifact missing for variant "light": ');
    expect(error.message).toContain(expectedTail);
    expect(firstLine(error.message).endsWith(expectedTail)).toBe(true);
  });

  it("nodeArtefactUrls throws WASM_LOAD_ERROR for an absent variant", () => {
    expect(typeof entry.nodeArtefactUrls).toBe("function");
    const error = captured(() => entry.nodeArtefactUrls(ABSENT));
    expect(error).toBeInstanceOf(GwenError);
    if (!(error instanceof GwenError)) return;
    expect(error.code).toBe("CORE:WASM_LOAD_ERROR");
    const expectedTail = `${WASM_DIR}absent${path.sep}gwen_core_factory.js. Run pnpm build:wasm.`;
    expect(error.message).toContain('WASM artifact missing for variant "absent": ');
    expect(firstLine(error.message).endsWith(expectedTail)).toBe(true);
  });

  it("wasmArtifactDir locates an absent variant without throwing", () => {
    expect(typeof entry.wasmArtifactDir).toBe("function");
    const dir = entry.wasmArtifactDir(ABSENT);
    expect(dir.endsWith(`${WASM_DIR}absent`)).toBe(true);
  });
});
