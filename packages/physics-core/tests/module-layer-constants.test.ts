import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { LAYER_ALL, LAYER_ERROR_CODES, LayerRegistry, MAX_LAYERS } from "../src/index.js";
import {
  LAYER_ALL as moduleLayerAll,
  LAYER_ERROR_CODES as moduleLayerErrorCodes,
  LayerRegistry as moduleLayerRegistry,
  MAX_LAYERS as moduleMaxLayers,
} from "../src/module/index.js";

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const ENGINE_SPECIFIER = /^(#gwen\/|@gwenjs\/core(\/|$))/;

/** Resolve a relative `.js` specifier to the `.ts` source it stands for. */
function resolveSource(from: string, specifier: string): string {
  const base = path.resolve(path.dirname(from), specifier.replace(/\.js$/, ""));
  const candidates = [`${base}.ts`, path.join(base, "index.ts")];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) throw new Error(`No source for ${specifier} from ${from}`);
  return found;
}

function specifiersOf(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const found: string[] = [];
  for (const statement of source.statements) {
    if (
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      found.push(statement.moduleSpecifier.text);
    }
  }
  return found;
}

/** Every engine specifier found in the files the module entry reaches through relative imports. */
function engineHitsFrom(entry: string): string[] {
  const seen = new Set<string>();
  const hits: string[] = [];
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const specifier of specifiersOf(file)) {
      if (ENGINE_SPECIFIER.test(specifier))
        hits.push(`${path.relative(srcRoot, file)} -> ${specifier}`);
      else if (specifier.startsWith(".")) queue.push(resolveSource(file, specifier));
    }
  }
  return hits.sort();
}

describe("module entry layer constants", () => {
  it("module entry exports the layer constants from engine-free files", () => {
    expect(moduleLayerAll).toBe(LAYER_ALL);
    expect(moduleMaxLayers).toBe(MAX_LAYERS);
    expect(moduleLayerErrorCodes).toBe(LAYER_ERROR_CODES);
    expect(moduleLayerRegistry).toBe(LayerRegistry);
    expect(engineHitsFrom(path.join(srcRoot, "module", "index.ts"))).toEqual([]);
  });
});
