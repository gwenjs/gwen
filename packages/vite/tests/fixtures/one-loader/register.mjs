/**
 * Hooks of the child process of `one-loader.test.ts`: plain Node runs the sources of the packages,
 * with no `dist`. Only files under `packages/<name>/src` are touched: Node reads the files of a
 * game as it does in a real project.
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gwenSourceAliases } from "../../../../../vitest.aliases.ts";

const aliases = gwenSourceAliases();
/** jiti resolves by itself: give it the same sources. It reads this when it is made. */
process.env["JITI_ALIAS"] = JSON.stringify(
  Object.fromEntries(
    aliases
      .filter(({ find }) => find.source.startsWith("^@gwenjs"))
      .map(({ find, replacement }) => [find.source.slice(1, -1).replaceAll("\\", ""), replacement]),
  ),
);
// The `define` of the Vitest project that runs the test.
globalThis.__GWEN_DEV__ = process.env["GWEN_DEV"] === "true";

const isSource = (url) => /\/packages\/[^/]+\/src\//.test(url ?? "");

/** The file a relative import of a source stands for. */
function sourceFile(specifier, parent) {
  const base = fileURLToPath(new URL(specifier, parent));
  const tried = [`${base}.ts`, `${base}/index.ts`, base.replace(/\.js$/, ".ts")];
  return tried.find((file) => file.endsWith(".ts") && existsSync(file));
}

registerHooks({
  resolve(specifier, context, next) {
    // What `loadDefaultModule` asks for, for the test of it.
    const asked = context.parentURL?.endsWith("/packages/app/src/module-load.ts");
    if (asked && process.env["ASKED"]) appendFileSync(process.env["ASKED"], `${specifier}\n`);
    const alias = aliases.find(({ find }) => find.test(specifier));
    if (alias) return { url: pathToFileURL(alias.replacement).href, shortCircuit: true };
    if (specifier.startsWith(".") && isSource(context.parentURL)) {
      const file = sourceFile(specifier, context.parentURL);
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!isSource(url) || !url.endsWith(".ts")) return next(url, context);
    const code = readFileSync(fileURLToPath(url), "utf8");
    const source = stripTypeScriptTypes(code, { mode: "transform", sourceUrl: url });
    return { format: "module", source, shortCircuit: true };
  },
});
