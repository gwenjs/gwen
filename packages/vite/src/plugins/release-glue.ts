/**
 * `gwen:release-glue`: a production build gives the generated entry a smaller WASM glue.
 *
 * - The list of the export names is empty. The build compares it with the binary here, so the
 *   player does not. At load, `checkGwenModule` still compares the build id: a sha256 of the binary.
 * - `init`, the asynchronous loader of wasm-bindgen, is left out: the bridge compiles the binary
 *   itself and calls `initSync`.
 *
 * Only the entry gets this copy. A game that imports `@gwenjs/core/wasm/<variant>/factory` itself,
 * the dev server, a development build and Node read the file as it is on disk.
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import MagicString from "magic-string";
import type { Expression, ObjectExpression, ObjectProperty, Statement } from "oxc-parser";
import type { Plugin } from "vite";
import { RESOLVED_ENTRY_ID } from "../entry-gen.js";
import { parseModule, pathWithoutQuery } from "../pipeline/parse.js";
import { devFromResolvedConfig } from "./dev-from-config.js";

/** The query of the copy of the glue, beside the module of the file as it is. */
const RELEASE = "?gwen-release";

function isCoreFactory(id: string): boolean {
  return id.startsWith("@gwenjs/core/wasm/") && id.endsWith("/factory");
}

/** `{ ... }` of `export const CONTRACT = { ... }`, or of the `return { ... }` of `createGlue`. */
function objectOf(statement: Statement): ObjectExpression | undefined {
  if (statement.type !== "ExportNamedDeclaration") return undefined;
  const { declaration } = statement;
  if (declaration?.type === "VariableDeclaration") {
    const value = declaration.declarations[0]?.init;
    return value?.type === "ObjectExpression" ? value : undefined;
  }
  if (declaration?.type !== "FunctionDeclaration") return undefined;
  const last = declaration.body?.body.at(-1);
  if (last?.type !== "ReturnStatement") return undefined;
  return last.argument?.type === "ObjectExpression" ? last.argument : undefined;
}

function nameOf({ key }: ObjectProperty): string | undefined {
  if (key.type === "Identifier") return key.name;
  return key.type === "Literal" && typeof key.value === "string" ? key.value : undefined;
}

/** The strings of an array that holds nothing else. */
function stringsOf(value: Expression): string[] | undefined {
  if (value.type !== "ArrayExpression") return undefined;
  const strings = value.elements.flatMap((item) =>
    item?.type === "Literal" && typeof item.value === "string" ? [item.value] : [],
  );
  return strings.length === value.elements.length ? strings : undefined;
}

/** True when the binary beside the glue has every export of `names`. */
async function hasEveryExport(glueFile: string, names: readonly string[]): Promise<boolean> {
  const bytes = await readFile(join(dirname(glueFile), "gwen_core_bg.wasm"));
  const module = await WebAssembly.compile(new Uint8Array(bytes));
  const found = new Set(WebAssembly.Module.exports(module).map((item) => item.name));
  return names.every((name) => found.has(name));
}

export function gwenReleaseGluePlugin(): Plugin {
  let release = false;
  return {
    name: "gwen:release-glue",
    enforce: "pre",
    // Never on the dev server: it reads the file as it is on disk.
    apply: "build",
    configResolved(config) {
      release = !devFromResolvedConfig(config);
    },
    async resolveId(id, importer) {
      if (!release || importer !== RESOLVED_ENTRY_ID || !isCoreFactory(id)) return null;
      const file = await this.resolve(id, importer, { skipSelf: true });
      return file === null || file.external !== false ? file : { ...file, id: file.id + RELEASE };
    },
    async transform(code, id) {
      if (!id.endsWith(RELEASE)) return null;
      const next = new MagicString(code);
      for (const statement of parseModule(id, code).program.body) {
        const properties = objectOf(statement)?.properties ?? [];
        for (const [index, property] of properties.entries()) {
          if (property.type !== "Property") continue;
          const name = nameOf(property);
          const previous = properties[index - 1];
          // The loader is the last member of `createGlue`: the comma before it goes with it.
          if (name === "init" && previous !== undefined) next.remove(previous.end, property.end);
          if (name !== "rawExports") continue;
          const names = stringsOf(property.value);
          // A list the binary does not match stays: the player gets CORE:WASM_GLUE_MISMATCH.
          if (names !== undefined && (await hasEveryExport(pathWithoutQuery(id), names))) {
            next.overwrite(property.value.start, property.value.end, "[]");
          }
        }
      }
      return { code: next.toString(), map: next.generateMap({ hires: true }) };
    },
  };
}
