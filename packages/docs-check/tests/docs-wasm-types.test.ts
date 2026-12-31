/**
 * The types of a loaded WASM module are declared in `@gwenjs/schema`: a plugin names them with
 * no import of `@gwenjs/core`.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** A plugin helper that knows `@gwenjs/schema` and nothing else. */
const SCHEMA_SNIPPET = `
import type {
  WasmChannelOptions,
  WasmModuleHandle,
  WasmRegionView,
  WasmRingBuffer,
} from '@gwenjs/schema'

interface Exports extends WebAssembly.Exports {
  step(dt: number): void
}

export const commands: WasmChannelOptions = {
  name: 'commands',
  direction: 'ts→wasm',
  capacity: 4,
  itemByteSize: 16,
  byteOffset: 70000,
}

export function write(handle: WasmModuleHandle<Exports>, dt: number): number | undefined {
  handle.exports.step(dt)
  const agents: WasmRegionView = handle.region('agents')
  const channel: WasmRingBuffer = handle.channel(commands.name)
  channel.push(new Float32Array(4))
  return agents.f32[0]
}
`;

/** Compile `code` with `@gwenjs/schema` as the only mapped package. */
function compileWithSchemaAlone(code: string): { diagnostics: string[]; files: string[] } {
  const snippet = path.join(repoRoot, "packages/docs-check/__schema_wasm_types__.ts");
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { "@gwenjs/schema": [path.join(repoRoot, "packages/schema/src/index.ts")] },
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.esnext.disposable.d.ts"],
    types: [],
  };
  const host = ts.createCompilerHost(options, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) =>
    path.resolve(fileName) === snippet
      ? ts.createSourceFile(fileName, code, languageVersion, true, ts.ScriptKind.TS)
      : read(fileName, languageVersion, onError, shouldCreate);
  const exists = host.fileExists.bind(host);
  host.fileExists = (fileName) => path.resolve(fileName) === snippet || exists(fileName);
  const program = ts.createProgram([snippet], options, host);
  return {
    diagnostics: ts
      .getPreEmitDiagnostics(program)
      .map((d) => `TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`),
    files: program.getSourceFiles().map((file) => path.resolve(file.fileName)),
  };
}

describe("wasm module types of schema", () => {
  it("a snippet names the wasm handle types from schema alone", () => {
    const { diagnostics, files } = compileWithSchemaAlone(SCHEMA_SNIPPET);
    expect(diagnostics).toEqual([]);
    const foreign = files.filter((file) => /[\\/]packages[\\/](core|kit)[\\/]/.test(file));
    expect(foreign).toEqual([]);
  });
});
