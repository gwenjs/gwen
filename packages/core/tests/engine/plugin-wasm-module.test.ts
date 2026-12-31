/**
 * A plugin calls `loadWasmModule` in the `setup` of `definePlugin`, with no cast: the support file
 * compiles against the sources, then runs on a real engine with a real `.wasm`.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createRealEngine } from "../../src/testing/create-real-engine.js";
import { createStepPlugin, type StepSession } from "../support/plugin-wasm-module.js";

/**
 * (memory (export "memory") 8)
 * (func (export "gwen_plugin_api_version") (result i32) (i32.const 2001000))
 * (func (export "step") (param f32)   ;; f32 at 65536 += the parameter
 *   (f32.store (i32.const 65536) (f32.add (f32.load (i32.const 65536)) (local.get 0))))
 */
const STEP_WASM = Uint8Array.from(
  Buffer.from(
    "0061736d010000000109026000017f60017d0003030200010503010008072b03066d656d6f72790200176777656e5f706c7567696e5f6170695f76657273696f6e0000047374657000010a1d02070041e890fa000b130041808004418080042a02002000923802000b",
    "hex",
  ),
);

const packageDir = decodeURIComponent(new URL("../..", import.meta.url).pathname)
  .replace(/^\/([A-Za-z]:)/, "$1")
  .replace(/\/$/, "");

/** What `tsc` reports on one file, with the options of the package's test config. */
function diagnosticsOf(file: string): string[] {
  const config = ts.readConfigFile(`${packageDir}/tsconfig.test.json`, (path) =>
    ts.sys.readFile(path),
  );
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, packageDir);
  const program = ts.createProgram([file], { ...options, noEmit: true });
  const source = program.getSourceFile(file);
  if (source === undefined) return [`${file} is not in the program`];
  return [
    ...program.getSyntacticDiagnostics(source),
    ...program.getSemanticDiagnostics(source),
  ].map((d) => `TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
}

describe("loadWasmModule from a plugin", () => {
  it("a definePlugin setup loads a real wasm and a frame steps it", async () => {
    expect(diagnosticsOf(`${packageDir}/tests/support/plugin-wasm-module.ts`)).toEqual([]);

    const real = await createRealEngine({ variant: "light", maxEntities: 16 });
    try {
      const sessions: StepSession[] = [];
      await real.engine.use(createStepPlugin(STEP_WASM, (session) => sessions.push(session)));
      await real.advance(1, 1 / 64);

      expect(sessions.map((session) => session.pushed)).toEqual([true]);
      // 1 written by TypeScript, plus the frame's dt added by the module's `step`.
      expect(sessions[0]?.read()).toEqual({
        agent: 1 + 1 / 64,
        popped: true,
        command: [1, 0, 0, 0],
        stored: [1, 0, 0, 0],
      });
    } finally {
      await real.dispose();
    }
  }, 120_000);
});
