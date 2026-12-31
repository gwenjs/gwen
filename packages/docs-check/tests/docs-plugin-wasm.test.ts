/**
 * `loadWasmModule` in a plugin: `@gwenjs/schema` alone types the call, and the WASM example of
 * the custom-plugin page compiles as written.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  { file: "docs/kit/custom-plugin.md", heading: "## WASM Plugins" },
  { file: "docs/fr/kit/custom-plugin.md", heading: "## Plugins WASM" },
];

/** A plugin that knows `@gwenjs/schema` and nothing else. */
const SCHEMA_PLUGIN = `
import type {
  GwenPlugin,
  GwenPluginEngine,
  WasmChannelOptions,
  WasmModuleHandle,
  WasmModuleOptions,
  WasmRegionView,
  WasmRingBuffer,
} from '@gwenjs/schema'

interface Exports extends WebAssembly.Exports {
  step(dt: number): void
}

export async function load(engine: GwenPluginEngine, bytes: BufferSource): Promise<void> {
  const channel: WasmChannelOptions = {
    name: 'commands',
    direction: 'ts→wasm',
    capacity: 4,
    itemByteSize: 16,
    byteOffset: 70000,
  }
  const options: WasmModuleOptions<Exports> = {
    name: 'mod',
    bytes,
    memory: { regions: [{ name: 'agents', byteOffset: 65536, byteLength: 1024, type: 'f32' }] },
    channels: [channel],
    step: (live, dt) => live.exports.step(dt),
  }
  const handle: WasmModuleHandle<Exports> = await engine.loadWasmModule(options)
  const agents: WasmRegionView = handle.region('agents')
  agents.f32[0] = 1
  const commands: WasmRingBuffer = handle.channel('commands')
  commands.push(new Float32Array(4))
}

export const plugin: GwenPlugin = {
  name: 'setup-engine',
  async setup(engine) {
    const handle = await engine.loadWasmModule<Exports>({ name: 'mod', url: './mod.wasm' })
    handle.exports.step(0)
  },
}
`;

/** Compile `code` with `@gwenjs/schema` as the only mapped package. */
function compileWithSchemaAlone(code: string): { diagnostics: string[]; files: string[] } {
  const snippet = path.join(repoRoot, "packages/docs-check/__schema_plugin__.ts");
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

/** The first `ts` fence under the WASM heading of a page. */
function wasmExample({ file, heading }: (typeof PAGES)[number]): Fence {
  const markdown = readFileSync(path.join(repoRoot, file), "utf8");
  const from = markdown.split("\n").indexOf(heading) + 1;
  expect(from, `${file} has the heading ${heading}`).toBeGreaterThan(0);
  const fence = extractFences(markdown, file).find(
    (candidate) =>
      candidate.line > from && (candidate.language === "ts" || candidate.language === "typescript"),
  );
  if (!fence) throw new Error(`${file} has no ts fence under ${heading}`);
  return fence;
}

type Bytes = { start: number; end: number };

/** The bytes each memory region and each channel of the example takes, from its object literals. */
function memoryOf(code: string): { regions: Bytes[]; channels: Bytes[] } {
  const regions: Bytes[] = [];
  const channels: Bytes[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const values = new Map<string, number>();
      for (const member of node.properties) {
        if (ts.isPropertyAssignment(member) && ts.isNumericLiteral(member.initializer))
          values.set(member.name.getText(), Number(member.initializer.text));
      }
      const start = values.get("byteOffset") ?? Number.NaN;
      const length = values.get("byteLength");
      const capacity = values.get("capacity");
      const item = values.get("itemByteSize") ?? Number.NaN;
      if (length !== undefined) regions.push({ start, end: start + length });
      if (capacity !== undefined) channels.push({ start, end: start + capacity * item });
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("example.ts", code, ts.ScriptTarget.Latest, true));
  return { regions, channels };
}

describe("loadWasmModule in a plugin", () => {
  it("a plugin engine typed with schema alone loads a wasm module", () => {
    const { diagnostics, files } = compileWithSchemaAlone(SCHEMA_PLUGIN);
    expect(diagnostics).toEqual([]);
    const foreign = files.filter((file) => /[\\/]packages[\\/](core|kit)[\\/]/.test(file));
    expect(foreign).toEqual([]);
  });

  it("the WASM example of the EN and FR pages compiles as written", () => {
    const examples = PAGES.map(wasmExample);
    const compiled = checkFences(examples.map((fence) => ({ ...fence, tag: "check" })));
    expect(compiled.map((failure) => failure.message)).toEqual([]);
    expect(examples.map((fence) => fence.tag)).toEqual(["check", "check"]);
    for (const example of examples) {
      const { regions, channels } = memoryOf(example.code);
      expect([regions.length, channels.length], example.file).toEqual([1, 1]);
      for (const channel of channels) {
        for (const region of regions) {
          const outside = channel.end <= region.start || channel.start >= region.end;
          expect(outside, `${example.file}: the channel is outside the region`).toBe(true);
        }
      }
    }
  });
});
