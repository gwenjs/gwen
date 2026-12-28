/**
 * The handle types no package used are gone from the source, the exports and the lists made from
 * them. They are types, erased at run time, so the exports are read by the compiler.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const UNUSED = /\b(?:AnimOpts|SpriteHandle|AnimatorHandle|MeshHandle)\b/g;
const ACTOR_CONTEXT = "packages/core/src/actor/runtime/actor-context.ts";

function read(relative: string): string {
  return readFileSync(`${REPO_ROOT}${relative}`, "utf8");
}

/** Every `file:name` of a removed name in the text. */
function hits(file: string, text: string): string[] {
  return [...text.matchAll(UNUSED)].map((match) => `${file}:${match[0]}`);
}

/** The names the renderer-core entry exports, values and types. */
function entryExports(): string[] {
  const entry = `${REPO_ROOT}packages/renderer-core/src/index.ts`;
  const program = ts.createProgram([entry], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    skipLibCheck: true,
    noEmit: true,
  });
  const source = program.getSourceFile(entry);
  const checker = program.getTypeChecker();
  const symbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);
  return symbol === undefined
    ? []
    : checker.getExportsOfModule(symbol).map((exported) => exported.getName());
}

describe("unused handle types", () => {
  it("the renderer-core entry exports no unused handle type", () => {
    const names = entryExports();
    expect(names).toContain("HTMLHandle");
    expect(names.filter((name) => hits("index", name).length > 0)).toEqual([]);
  });

  it("the export lists hold no unused handle type", () => {
    const lists = [
      "packages/renderer-core/public-api.snap.json",
      "packages/renderer-core/README.md",
      "packages/plugin-conformance/src/framework-entries.generated.ts",
    ];
    for (const file of lists) expect(read(file), file).toContain("HTMLHandle");
    expect(lists.flatMap((file) => hits(file, read(file)))).toEqual([]);
  });

  it("no source comment names an unused handle type", () => {
    const sources = readdirSync(`${REPO_ROOT}packages/renderer-core/src`, {
      recursive: true,
      encoding: "utf8",
    })
      .filter((file) => file.endsWith(".ts"))
      .map((file) => `packages/renderer-core/src/${file}`);
    expect(sources.length).toBeGreaterThan(0);
    expect([...sources, ACTOR_CONTEXT].flatMap((file) => hits(file, read(file)))).toEqual([]);

    // The example of `useEntityId` returns a type that it declares itself.
    const context = read(ACTOR_CONTEXT);
    const returned = /function useSprite\(src: string\): (\w+)/.exec(context)?.[1];
    expect(returned).toBeDefined();
    expect(context).toMatch(new RegExp(`\\* (?:interface|type) ${returned}\\b`));
  });
});
