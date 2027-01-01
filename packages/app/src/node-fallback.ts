/**
 * @file The hook of Node that speaks only after Node failed, and what stays said of a kit. Node.js only.
 *
 * The first copy of `@gwenjs/app` that reads a file installs the hook, and the others share it.
 * The hook stays for the life of the process.
 */

import { readFileSync, statSync } from "node:fs";
import nodeModule from "node:module";
import { fileURLToPath } from "node:url";
import { GwenError } from "@gwenjs/schema";
import { AppErrorCodes, causeText } from "./error-codes";
import { transformed } from "./node-fallback-transform";

interface Loaded {
  format?: string | null | undefined;
  source?: string | ArrayBuffer | NodeJS.TypedArray | null | undefined;
  shortCircuit?: boolean | undefined;
}
type Resolve = (s: string, context: { readonly parentURL?: string | undefined }) => { url: string };
type Load = (url: string, context: object) => Loaded;
interface Hooks {
  resolve(specifier: string, context: Parameters<Resolve>[1], next: Resolve): { url: string };
  load(url: string, context: object, next: Load): Loaded;
}
/** The types of Node 20 in this repository have neither of the two. */
const node: { registerHooks?: Function; stripTypeScriptTypes?: Function } & object = nodeModule;

/** One read by Node: what it loaded outside `node_modules`, and whether the hook spoke. */
export interface Read {
  readonly files: Map<string, number | undefined>;
  spoke: boolean;
}

/** The reads in progress, one set for the process, whatever copy of this package asks. */
const KEY: unique symbol = Symbol.for("gwen:node-fallback");
const shared: NodeJS.Process & { [KEY]?: Set<Read> } = process;

const own = (url: string): boolean => url.startsWith("file:") && !url.includes("/node_modules/");
const stat = (path: string | URL) => statSync(path, { throwIfNoEntry: false });
/** The order of jiti, so that the file found is the one its second try would read. */
const ENDS = [".js", ".mjs", ".ts", ".mts"];
/** The file a relative specifier that Node refused stands for. */
function standsFor(specifier: string, parent: string): string | undefined {
  const base = specifier.replace(/\/$/, "");
  const tried = /\.m?js$/.test(specifier)
    ? [specifier.replace(/js$/, "ts")]
    : ["", "/index"].flatMap((index) => ENDS.map((end) => `${base}${index}${end}`));
  return tried.find((each) => stat(new URL(each, parent))?.isFile());
}

const codeOf = (error: unknown): string =>
  error instanceof Error && "code" in error ? String(error.code) : "";
/** The codes of Node for a module it did not find, by `import` and by `require`. */
const MISS = /^(ERR_MODULE_NOT_FOUND|ERR_UNSUPPORTED_DIR_IMPORT|MODULE_NOT_FOUND)$/;
const unstrippable = (error: unknown): boolean =>
  codeOf(error) === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX";

/** A cheap test first: most files cost nothing, and a false hit changes nothing. */
const SUSPECT =
  /\b(enum|namespace|module)\s|\bconstructor\b[\s\S]*\b(public|private|protected|readonly|override)\s|\bimport\s+[^\s{*]+\s*=|\bexport\s*=|<(?<=(?:[^\w$)\]\s]|^|\b(?:return|default|await|yield|throw|typeof|void|delete|case|else|of|in))\s*<)/;

/** True when Node, which strips only after the hooks, will refuse `source`. */
function refuses(source: string): boolean {
  if (!SUSPECT.test(source)) return false;
  // Keeps back the `ExperimentalWarning` of the strip, the one thing that runs here.
  const warn = process.emitWarning;
  process.emitWarning = () => {};
  try {
    node.stripTypeScriptTypes?.(source);
    return false;
  } catch (error) {
    return unstrippable(error);
  } finally {
    process.emitWarning = warn;
  }
}

function register(reads: Set<Read>): void {
  const spoke = () => reads.forEach((read) => (read.spoke = true));
  const hooks: Hooks = {
    resolve(specifier, context, next) {
      try {
        return next(specifier, context);
      } catch (first) {
        const { parentURL } = context;
        if (!MISS.test(codeOf(first))) throw first;
        if (!/^\.\.?(\/|$)/.test(specifier) || !parentURL || !own(parentURL)) throw first;
        const found = standsFor(specifier, parentURL);
        if (found === undefined) throw first;
        spoke();
        return next(found, context);
      }
    },
    load(url, context, next) {
      if (!own(url)) return next(url, context);
      const file = fileURLToPath(url);
      for (const read of reads) read.files.set(file, stat(file)?.mtimeMs);
      if (!/\.m?ts$/.test(file)) return next(url, context);
      let source: string;
      try {
        const given = next(url, context);
        const held = given.source;
        // A format that is not TypeScript was stripped by another hook.
        const done = !(given.format ?? "typescript").endsWith("typescript");
        if (done || held === null || held === undefined) return given;
        source = typeof held === "string" ? held : new TextDecoder().decode(held);
        if (!refuses(source)) return given;
      } catch (error) {
        // With no `"type"` in the `package.json`, Node strips here to know the format.
        if (!unstrippable(error)) throw error;
        source = readFileSync(file, "utf8");
      }
      spoke();
      return { format: "module", source: transformed(file, source), shortCircuit: true };
    },
  };
  node.registerHooks?.(hooks);
}

export function nodeFallback(): Set<Read> {
  const held = shared[KEY];
  if (held) return held;
  const reads = new Set<Read>();
  register(reads);
  return (shared[KEY] = reads);
}

/** The words of a limit of a kit that the game does not list: listed, jiti reads it. */
function limitOf(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  if ("gwenLimit" in error && typeof error.gwenLimit === "string") return error.gwenLimit;
  const required =
    error instanceof ReferenceError && error.message.startsWith("require is not defined");
  const type =
    error instanceof SyntaxError
      ? /does not provide an export named '(.+)'/.exec(error.message)?.[1]
      : undefined;
  if (!required && type === undefined) return undefined;
  // Node names there the file it read: for a missing export, the one that imports.
  const url = /file:\/\/[^\n]*?(?=:\d)/.exec(error.stack ?? "")?.[0];
  if (url === undefined || !/\.m?ts$/.test(url)) return undefined;
  const file = fileURLToPath(url);
  return required
    ? `${file}: \`require\` is not defined in an ES module. Write \`import\` in its place.`
    : `${file}: ${error.message}. If \`${type}\` is a type, write \`import type\`.`;
}

export const kitCause = (error: unknown): string => limitOf(error) ?? causeText(error);

/**
 * The build hook of a kit: a limit is said with the kit, another error stays as it is. What is no
 * function stays for hookable, which ignores it.
 */
export function limited(owner: string, event: string, hook: unknown): unknown {
  if (typeof hook !== "function") return hook;
  return async (...args: unknown[]): Promise<void> => {
    try {
      await hook(...args);
    } catch (cause) {
      const limit = limitOf(cause);
      if (limit === undefined) throw cause;
      const message = `Module "${owner}" hook "${event}" threw: ${limit}`;
      throw new GwenError(AppErrorCodes.MODULE_LOAD_FAILED, message, { cause });
    }
  };
}
