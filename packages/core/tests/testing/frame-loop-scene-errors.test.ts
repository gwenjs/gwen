import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GwenError } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { measureFrameLoop } from "../../src/testing.js";

const SLOTS_HINT = "Build the gwen-core wasm of this variant again, then run the bench once more.";
const HANDLERS_HINT =
  "Do not wrap or replace handle.advance in install: the reference system must run once per frame.";

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (caught) {
    return caught;
  }
  throw new Error("measureFrameLoop resolved instead of rejecting");
}

function sourceOf(url: string): string {
  return readFileSync(fileURLToPath(new URL(url, import.meta.url)), "utf8");
}

describe("measureFrameLoop errors", () => {
  it("the slot mismatch site throws CORE:FRAME_LOOP_SLOTS_MISMATCH with composable, what and hint", () => {
    // `spawnScene` runs before `install` and `bulkSpawnWithTransforms` returns `n` slots:
    // no public path reaches this throw, so the source is the only observable.
    const source = sourceOf("../../src/testing/frame-loop-scene.ts");
    expect(source).toContain('SLOTS_MISMATCH: "CORE:FRAME_LOOP_SLOTS_MISMATCH"');
    const at = source.indexOf("slots.length !== n");
    expect(at).not.toBe(-1);
    const site = source
      .slice(at, source.indexOf("const engine = handle.engine", at))
      .replace(/\s+/g, " ");
    expect(site).toContain("throw new GwenError(");
    expect(site).toContain("FrameLoopErrorCodes.SLOTS_MISMATCH");
    expect(site).toContain(
      "`bulkSpawnWithTransforms returned ${slots.length} slots, expected ${n}.`",
    );
    expect(site).toContain('composable: "measureFrameLoop"');
    expect(site).toContain(`hint: __GWEN_DEV__ ? "${SLOTS_HINT}" : undefined`);
  });

  it("measureFrameLoop rejects with CORE:FRAME_LOOP_HANDLERS_MISMATCH when install doubles advance", async () => {
    const previousCi = process.env.CI;
    process.env.CI = "true";
    try {
      const error = await rejection(
        measureFrameLoop({
          variant: "light",
          install: async (handle) => {
            const real = handle.advance.bind(handle);
            handle.advance = async (frames, dt) => {
              await real(frames, dt);
              await real(frames, dt);
            };
            return [];
          },
        }),
      );
      expect(error).toBeInstanceOf(GwenError);
      if (!(error instanceof GwenError)) return;
      expect(error.code).toBe("CORE:FRAME_LOOP_HANDLERS_MISMATCH");
      expect(error.composable).toBe("measureFrameLoop");
      // The hint is a dev-only text (`__GWEN_DEV__ ? … : undefined`).
      expect(error.hint).toBe(__GWEN_DEV__ ? HANDLERS_HINT : undefined);
      expect(error.message).toContain(
        "[measureFrameLoop()] frame handlers ran update=28 render=28, expected 14.",
      );
      if (__GWEN_DEV__) expect(error.message).toContain(`Fix: ${HANDLERS_HINT}`);
      else expect(error.message).not.toContain("Fix:");
    } finally {
      if (previousCi === undefined) delete process.env.CI;
      else process.env.CI = previousCi;
    }
  }, 60_000);

  it("the TSDoc of measureFrameLoop lists the codes it throws", () => {
    const source = sourceOf("../../src/testing/frame-loop-scene.ts");
    const at = source.indexOf("export async function measureFrameLoop(");
    const open = source.lastIndexOf("/**", at);
    const close = source.lastIndexOf("*/", at);
    const doc =
      open !== -1 && close > open && source.slice(close + 2, at).trim() === ""
        ? source.slice(open, close)
        : "";
    expect(doc).toContain("@throws {GwenError} CORE:FRAME_LOOP_SLOTS_MISMATCH");
    expect(doc).toContain("@throws {GwenError} CORE:FRAME_LOOP_HANDLERS_MISMATCH");
  });

  it("both frame-loop codes are anchored in the EN and FR error pages", () => {
    for (const page of ["../../../../docs/api/errors.md", "../../../../docs/fr/api/errors.md"]) {
      const text = sourceOf(page);
      expect(text).toContain(
        "### CORE:FRAME_LOOP_SLOTS_MISMATCH {#core-frame-loop-slots-mismatch}",
      );
      expect(text).toContain(
        "### CORE:FRAME_LOOP_HANDLERS_MISMATCH {#core-frame-loop-handlers-mismatch}",
      );
    }
  });
});
