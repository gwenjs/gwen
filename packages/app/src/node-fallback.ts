/**
 * @file The hooks of Node that speak only after Node failed, and what stays said of a kit. Node.js only.
 *
 * The first copy of `@gwenjs/app` that reads a file installs the `resolve` hook, and the others share
 * it. It stays for the life of the process. A `load` hook is there only while a file that Node will
 * refuse waits: before Node 22.22.3, 24.11.1 and 25.1.0, any `load` hook breaks the `import()` of a
 * CommonJS file that requires an ES module, or a `.json` already required.
 *
 * Limits:
 * - Before those versions, such a CommonJS file still fails when it is imported in the same turn as
 *   an `import.meta.resolve()` of a refused file, or as a `require()` that read one twice, or when a
 *   required CommonJS file runs the `import()` of both at its top level. Move the import, list the
 *   kit, or update Node.
 * - Before those versions, it also fails beside a refused file that a failed `require()` read and
 *   that did not run. Restart the process.
 * - A `resolve` hook added after this one that answers and does not call the next one gives its
 *   refused file to Node alone. Add that hook before the first read, or list the kit.
 */

import { readFileSync, statSync } from "node:fs";
import nodeModule from "node:module";
import { fileURLToPath } from "node:url";
import { satisfies } from "semver";
import { causeText } from "./error-codes";
import { transformed } from "./node-fallback-transform";

interface Loaded {
  format?: string | null | undefined;
  source?: string | ArrayBuffer | NodeJS.TypedArray | null | undefined;
  shortCircuit?: boolean | undefined;
}
interface Context {
  readonly parentURL?: string | undefined;
  /** An array in some versions of Node, a `Set` in others. */
  readonly conditions?: Iterable<string> | undefined;
}
interface Found {
  url: string;
  shortCircuit?: boolean | undefined;
}
type Resolve = (s: string, context: Context) => Found;
type Load = (url: string, context: object) => Loaded;
interface Hooks {
  resolve?(specifier: string, context: Context, next: Resolve): Found;
  load?(url: string, context: object, next: Load): Loaded;
}
interface Registered {
  deregister(): void;
}
/** The types of Node 20 in this repository have neither of the two. */
const node: { registerHooks?: Function; stripTypeScriptTypes?: Function } & object = nodeModule;
const hookNode = (hooks: Hooks): Registered | undefined => node.registerHooks?.(hooks);

/** One read by Node: what it resolved outside `node_modules`, and whether a hook spoke. */
export interface Read {
  readonly files: Map<string, number | undefined>;
  /** The addresses of the framework asked during the read: their text is never read. */
  readonly framework: Set<string>;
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

/** Says if Node will refuse `file`, which is read once for each of its times. */
function asked(): (file: string, time: number | undefined) => boolean {
  const known = new Map<string, readonly [number | undefined, boolean]>();
  return (file, time) => {
    const last = known.get(file);
    if (last && last[0] === time) return last[1];
    try {
      const says = refuses(readFileSync(file, "utf8"));
      known.set(file, [time, says]);
      return says;
    } catch {
      // Not a file that can be read: Node says so at the load.
      return false;
    }
  };
}

/**
 * Says if a `require` reads the address a `resolve` gave. It loads a graph as it resolves it, with
 * no microtask between, and the conditions of the `import`s in that graph say "import".
 */
function requiring(): (url: string, context: Context) => boolean {
  /** What the `require` in progress resolved. */
  const graph = new Set<string>();
  return (url, { conditions, parentURL = "" }) => {
    const required = [...(conditions ?? [])].includes("require") || graph.has(parentURL);
    if (required) {
      if (graph.size === 0) queueMicrotask(() => graph.clear());
      graph.add(url);
    }
    return required;
  };
}

/**
 * What a transformed file asks as its code starts: its graph is linked, so Node holds it. Before
 * that, Node 24.15 and later can forget a file that loaded, as one whose dependency is missing, and
 * load it again. An old Node forgets no file of an `import`: there its load says that Node holds it.
 */
const RUNS = "gwen:runs";

/** The versions of Node that any `load` hook breaks. They are all released: the list is closed. */
const OLD = "<22.22.3 || >=24.0.0 <24.11.1 || 25.0";

/**
 * The `load` hook that transforms a refused file, registered only while one waits for its load.
 * The function returned takes the address that a `resolve` gave for such a file. `held` has the
 * addresses that Node holds: an `import` of one asks no `load`.
 */
function onDemand(spoke: () => void, held: Set<string>): (url: string, required: boolean) => void {
  const old = satisfies(process.versions.node, OLD);
  /** The addresses of the refused files whose load did not come yet. */
  const waiting = new Set<string>();
  /** Those that a `require` waits for: when it fails at its link, Node can forget them. */
  const byRequire = new Set<string>();
  let hook: Registered | undefined;
  const off = (): void => {
    hook?.deregister();
    hook = undefined;
  };
  const load = (url: string, context: object, next: Load): Loaded => {
    if (!own(url)) return next(url, context);
    const file = fileURLToPath(url);
    // A hook above ours can change the address. The one that waits can be that of another load.
    const exact = waiting.delete(url);
    const waited = exact || [...waiting].some((each) => fileURLToPath(each) === file);
    if (!waited) return next(url, context);
    // An old Node gets the hook back for the next refused file, see below.
    if (old || waiting.size === 0) off();
    let source: string;
    try {
      const given = next(url, context);
      const text = given.source;
      // A format that is not TypeScript was stripped by another hook.
      const stripped = !(given.format ?? "typescript").endsWith("typescript");
      if (stripped || text === null || text === undefined) return given;
      source = typeof text === "string" ? text : new TextDecoder().decode(text);
      if (!refuses(source)) return given;
    } catch (error) {
      // With no `"type"` in the `package.json`, Node strips here to know the format.
      if (!unstrippable(error)) throw error;
      source = readFileSync(file, "utf8");
    }
    spoke();
    // On line 1, so that the lines of the errors stay.
    const read = `import.meta.resolve("${RUNS}");${transformed(file, source)}`;
    // On an old Node, a second `import` before the code runs would leave a hook that no load takes.
    // A changed address is not one a `resolve` gave: nothing is known of it.
    if (old && exact && !byRequire.delete(url)) held.add(url);
    return { format: "module", source: read, shortCircuit: true };
  };
  const on = (): void => {
    if (waiting.size > 0) hook ??= hookNode({ load });
  };
  /** What was resolved and never loaded: `import.meta.resolve`, an import given up. */
  const drop = (): void => {
    waiting.clear();
    byRequire.clear();
    off();
  };
  return (url, required) => {
    // A `require` asks `load` again for a file that Node holds.
    if (!required && held.has(url)) return;
    if (required) byRequire.add(url);
    else byRequire.delete(url);
    waiting.add(url);
    // An old Node resolves all the imports, then loads them one after the other, a microtask each:
    // so the hook is never there for the file next to a refused one.
    if (old && !required) queueMicrotask(on);
    else on();
    setImmediate(drop);
  };
}

function register(reads: Set<Read>): void {
  const spoke = () => reads.forEach((read) => (read.spoke = true));
  /** Marks what `@gwenjs/` names, and what a marked file names by a relative path. */
  const mark = (found: Found, specifier: string, parent = ""): Found => {
    for (const { framework } of reads) {
      const inside = specifier.startsWith(".") && framework.has(parent);
      if (inside || specifier.startsWith("@gwenjs/")) framework.add(found.url);
    }
    return found;
  };
  const held = new Set<string>();
  const wait = onDemand(spoke, held);
  const refused = asked();
  const required = requiring();
  /** Notes a file outside `node_modules`, and waits for the load of one that Node will refuse. */
  const note = (found: Found, context: Context): Found => {
    const sync = required(found.url, context);
    if (!own(found.url)) return found;
    const file = fileURLToPath(found.url);
    const time = stat(file)?.mtimeMs;
    for (const read of reads) if (!read.files.has(file)) read.files.set(file, time);
    if (/\.m?ts$/.test(file) && refused(file, time)) {
      wait(found.url, sync);
    }
    return found;
  };
  hookNode({
    resolve(specifier, context, next) {
      if (specifier === RUNS) {
        held.add(context.parentURL ?? "");
        return { url: "node:module", shortCircuit: true };
      }
      let found: Found;
      try {
        found = mark(next(specifier, context), specifier, context.parentURL);
      } catch (first) {
        const { parentURL } = context;
        if (!MISS.test(codeOf(first))) throw first;
        if (!/^\.\.?(\/|$)/.test(specifier) || !parentURL || !own(parentURL)) throw first;
        const path = standsFor(specifier, parentURL);
        if (path === undefined) throw first;
        spoke();
        found = mark(next(path, context), specifier, parentURL);
      }
      return note(found, context);
    },
  });
}

export function nodeFallback(): Set<Read> {
  const held = shared[KEY];
  if (held) return held;
  const reads = new Set<Read>();
  register(reads);
  return (shared[KEY] = reads);
}

/** The words of a limit of a kit that the game does not list: listed, jiti reads it. */
export function limitOf(error: unknown): string | undefined {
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
