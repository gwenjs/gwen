/**
 * Tests @gwenjs/vite
 * `gwen({ optimizer: true })` on a real `vite build`: the built system chunk, not the transform.
 */

import { fileURLToPath } from "node:url";
import { parseSync } from "oxc-parser";
import type { PluginOption } from "vite";
import { describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { gwenVitePlugin } from "../src/plugins/index.js";
import { build } from "./isolated-server.js";

const project = fileURLToPath(new URL("./fixtures/optimizer-build/", import.meta.url));

/** The chunks of one build of the fixture system, joined, with the plugins `plugins`. */
async function chunksWith(plugins: PluginOption): Promise<string> {
  const result = await build({
    configFile: false,
    root: project,
    mode: "production",
    logLevel: "silent",
    plugins: [plugins],
    build: {
      write: false,
      minify: false,
      lib: { entry: "src/main.ts", formats: ["es"], fileName: "main" },
    },
  });
  const parts: string[] = [];
  for (const group of Array.isArray(result) ? result : [result]) {
    if (!("output" in group)) continue;
    for (const item of group.output) if (item.type === "chunk") parts.push(item.code);
  }
  return parts.join("\n");
}

/** The chunks of one build of the fixture system through `gwen()`, with the optimizer on or off. */
function chunksOf(optimizer: boolean): Promise<string> {
  return chunksWith(gwen({ optimizer }));
}

/** The built system: from its top-level query descriptor array to the end of the chunk. */
function systemOf(code: string): string {
  const at = code.search(/^(?:const|var) _gwen_q\d+ = \[/m);
  return at < 0 ? "" : code.slice(at);
}

/** `code` from the head of its first row loop to the end of the chunk. */
function fromRowHead(code: string): string {
  const at = code.indexOf("for (let i = 0; i < chunk.count");
  return at < 0 ? "" : code.slice(at);
}

/** The row loop of the built system, from its head to the end of the chunk. */
function rowLoopOf(code: string): string {
  return fromRowHead(systemOf(code));
}

/** Every value of every numeric literal of `code`, sorted. */
function numbersOf(code: string): number[] {
  const values: number[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node !== "object" || node === null) return;
    if (
      "type" in node &&
      node.type === "Literal" &&
      "value" in node &&
      typeof node.value === "number"
    ) {
      values.push(node.value);
    }
    for (const child of Object.values(node)) visit(child);
  };
  visit(parseSync("chunk.js", code).program);
  return values.sort((a, b) => a - b);
}

describe("an optimizer build", () => {
  it("an optimizer build hoists the column reads out of the row loop", async () => {
    const on = await chunksOf(true);
    const off = await chunksOf(false);
    // The query descriptor array sits at module scope, before the system it feeds. `false` hoists
    // no query array either.
    expect(systemOf(on)).toMatch(/^(?:const|var) _gwen_q\d+ = \[[^\n]*\n(?:const|var) Spinner = /);
    expect(off).not.toContain("_gwen_q");
    expect(rowLoopOf(on)).not.toBe("");
    expect(on).toContain("_gwen_c0");
    expect(rowLoopOf(on)).not.toContain("chunk.get(");
    expect(off).not.toContain("_gwen_c0");
    expect(fromRowHead(off)).toContain("chunk.get(");
  }, 120_000);

  it("gwen() with no optimizer option hoists the column reads out of the row loop", async () => {
    const code = await chunksWith(gwen());
    expect(rowLoopOf(code)).not.toBe("");
    expect(code).toContain("_gwen_c0");
    expect(rowLoopOf(code)).not.toContain("chunk.get(");
  }, 120_000);

  it("gwenVitePlugin() with no optimizer option hoists the column reads out of the row loop", async () => {
    const code = await chunksWith(gwenVitePlugin());
    expect(rowLoopOf(code)).not.toBe("");
    expect(code).toContain("_gwen_c0");
    expect(rowLoopOf(code)).not.toContain("chunk.get(");
  }, 120_000);

  it("an optimizer build adds no numeric literal to the optimizer-off build", async () => {
    const on = await chunksOf(true);
    const off = await chunksOf(false);
    // Precondition: the optimizer ran, or both builds would be equal and the test would prove nothing.
    expect(on).toContain("_gwen_c0");
    expect(numbersOf(on)).toEqual(numbersOf(off));
  }, 120_000);
});
