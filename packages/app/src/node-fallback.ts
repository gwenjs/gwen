/**
 * @file The hooks of Node that speak only after Node failed, and what stays said of a kit. Node.js only.
 *
 * A script config read again gets an address with a mark, and its `resolve` hands the mark down to
 * the files of the game, so that Node reads them again too.
 *
 * The first copy of `@gwenjs/app` that reads a file installs the hooks, and the others share them.
 * They stay for the life of the process. Before Node 22.22.3, 24.11.1 and 25.1.0, any `load` hook
 * breaks the `import()` of a CommonJS file that requires an ES module, or a `.json` already
 * required: there only `resolve` stays, and `load` is there while a file that Node will refuse waits.
 *
 * Limits:
 * - Before those versions, such a CommonJS file still fails when it is imported in the same turn as
 *   an `import.meta.resolve()` of a refused file, or as a `require()` that read one twice, or when a
 *   required CommonJS file runs the `import()` of both at its top level. Move the import, list the
 *   kit, or update Node.
 * - Before those versions, it also fails beside a refused file that a failed `require()` read and
 *   that did not run. Restart the process. Up to 22.19.0 and 24.6.0, it also fails when imported
 *   in the same turn after a second `import()` of a file whose read failed. Move the import.
 * - Before those versions, a `resolve` hook added after this one that answers and does not call the
 *   next one gives its refused file to Node alone. Add that hook before the first read, or list the
 *   kit.
 */

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import nodeModule from "node:module";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { satisfies } from "semver";
import { causeText } from "./error-codes";
import { isPlainRecord } from "./merge";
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
type ResolveHook = (specifier: string, context: Context, next: Resolve) => Found;
type LoadHook = (url: string, context: object, next: Load) => Loaded;
interface Hooks {
  resolve?: ResolveHook;
  load?: LoadHook;
}
interface Registered {
  deregister(): void;
}
/** The types of Node 20 in this repository have neither of the two. */
const node: { registerHooks?: Function; stripTypeScriptTypes?: Function } & object = nodeModule;
const hookNode = (hooks: Hooks): Registered | undefined => node.registerHooks?.(hooks);

/** One read by Node: what it saw outside `node_modules`, and whether a hook spoke. */
export interface Read {
  readonly files: Map<string, number | undefined>;
  /** The addresses of the framework asked during the read: their text is never read. */
  readonly framework: Set<string>;
  spoke: boolean;
}

/** The reads in progress, one set for the process, whatever copy of this package asks. */
const KEY: unique symbol = Symbol.for("gwen:node-fallback");
const HELD: unique symbol = Symbol.for("gwen:held");
const HOMES: unique symbol = Symbol.for("gwen:read-homes");
const BY_JITI: unique symbol = Symbol.for("gwen:read-by-jiti");
const shared: NodeJS.Process & {
  [KEY]?: Set<Read>;
  [HELD]?: Map<string, Noted>;
  [HOMES]?: Map<string, string>;
  [BY_JITI]?: Set<string>;
} = process;

/** A file outside `node_modules` that Node read, or that an old one was asked for. */
export interface Noted {
  /** The time of the file at its last read, or at the last line that named it. */
  time: number | undefined;
  /** On an old Node, the addresses that an `import` asked. */
  readonly imports: Set<string>;
  /** False on an old Node while only a `require` asked: the cache says then if Node holds it. */
  loaded: boolean;
}

/** Each file noted, for the life of the process, whoever imports. */
export const heldByNode = (): Map<string, Noted> => (shared[HELD] ??= new Map());

/** The cache of `require`, one for the process, whatever file the `require` is made for. */
export const requireCache = nodeModule.createRequire(process.execPath).cache;

/** What a `resolve` of an old Node says of a file. */
interface Asked {
  readonly url: string;
  /** By a `require`. */
  readonly sync: boolean;
}

/**
 * A `load` reads the file. An old Node has its `resolve` alone: it reads at a new address of an
 * `import`, and at a `require` of a file that it does not hold.
 */
function hold(file: string, time: number | undefined, asked?: Asked): void {
  const last = heldByNode().get(file);
  const imports = last?.imports ?? new Set<string>();
  const again =
    asked !== undefined &&
    (asked.sync ? imports.size > 0 || file in requireCache : imports.has(asked.url));
  if (asked && !asked.sync) imports.add(asked.url);
  const loaded = asked === undefined || imports.size > 0;
  heldByNode().set(file, { time: again && last ? last.time : time, imports, loaded });
}

const own = (url: string): boolean => url.startsWith("file:") && !url.includes("/node_modules/");
const stat = (path: string | URL) => statSync(path, { throwIfNoEntry: false });

/** Says if the `package.json` of `folder` has a `name`. Nothing for a folder that has none. */
function named(folder: string): boolean | undefined {
  const manifest = join(folder, "package.json");
  if (!existsSync(manifest)) return undefined;
  try {
    const read: unknown = JSON.parse(readFileSync(manifest, "utf8"));
    return isPlainRecord(read) && typeof read["name"] === "string";
  } catch {
    return false;
  }
}

/** The folder of the game of `config`: the nearest package with a `name`, else the nearest one. */
export function homeOf(config: string): string {
  let nearest: string | undefined;
  for (let folder = dirname(config); ; folder = dirname(folder)) {
    const has = named(folder);
    if (has) return folder;
    if (has === false) nearest ??= folder;
    if (folder === dirname(folder)) return nearest ?? dirname(config);
  }
}

/** True for a file of the game: under `home`, out of `node_modules` and of a named package. */
export function isLocal(file: string, home: string): boolean {
  const path = relative(home, file);
  if (path.startsWith(`..${sep}`) || isAbsolute(path)) return false;
  if (path.split(sep).includes("node_modules")) return false;
  for (let folder = dirname(file); folder !== home; folder = dirname(folder)) {
    if (named(folder)) return false;
  }
  return true;
}

/** The mark of the address of a file read again. */
const READ = "gwen-read";

/** The game of each mark, for the process: the hooks of another copy read it. */
const homes = (): Map<string, string> => (shared[HOMES] ??= new Map());

/** An address at which Node holds nothing of `config`. `home`: where the mark is handed down. */
export function newAddress(config: string, home: string): string {
  const mark = randomUUID();
  homes().set(mark, home);
  const url = pathToFileURL(config);
  url.searchParams.set(READ, mark);
  return url.href;
}

/** The marks of the configs that jiti reads now, after Node failed on them. */
const byJitiNow = (): Set<string> => (shared[BY_JITI] ??= new Set());

/** The marks that `parent` can give: its own, and from jiti those of the configs it reads. */
function marksOf(parent: string): string[] {
  // jiti hands ES modules to Node from its own files. Not seen so, a local one stays old, with no error.
  if (parent.includes("/node_modules/jiti/")) return [...byJitiNow()];
  const mark = parent.includes(`${READ}=`) ? new URL(parent).searchParams.get(READ) : null;
  return mark === null ? [] : [mark];
}

/** Runs `read`, the one of jiti, for the config that Node was asked for at `address`. */
export async function whileJitiReads<Got>(address: string, read: () => Promise<Got>): Promise<Got> {
  const mark = new URL(address).searchParams.get(READ);
  if (mark !== null) byJitiNow().add(mark);
  try {
    return await read();
  } finally {
    if (mark !== null) byJitiNow().delete(mark);
  }
}

/** `found`, with the mark of its parent when it is a file of the same game. */
function handDown(found: Found, parent = ""): Found {
  if (!found.url.startsWith("file:")) return found;
  const mark = marksOf(parent).find((each) => {
    const home = homes().get(each);
    return home !== undefined && isLocal(fileURLToPath(found.url), home);
  });
  if (mark === undefined) return found;
  const url = new URL(found.url);
  // After what the address has already, which stays as written.
  url.search += `${url.search ? "&" : "?"}${READ}=${mark}`;
  return { ...found, url: url.href };
}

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

/** What `register` gives to the hooks of an old Node. */
interface Shared {
  /** The `resolve` of every Node. */
  readonly resolve: ResolveHook;
  /**
   * Notes `file` with its time, for the process and for each read in progress. `asked`: from the
   * `resolve` of an old Node, where a read keeps the time it already noted.
   */
  note(file: string, asked?: Asked): number | undefined;
  /** Transforms `file` when Node will refuse what `next` gives. Only then `starts` is asked. */
  read(url: string, file: string, context: object, next: Load, starts?: () => string): Loaded;
}

/**
 * What a transformed file of an old Node asks as its code starts: Node holds it. A file that a
 * `require` loads is held from there, not from its load: a `require` that fails forgets it.
 */
const RUNS = "gwen:runs";

/** The versions of Node that any `load` hook breaks. They are all released: the list is closed. */
const OLD = "<22.22.3 || >=24.0.0 <24.11.1 || 25.0";

/**
 * The hooks of an old Node: a `resolve` that stays, and a `load` there only while a refused file
 * waits for it. `held` has the addresses that Node holds: an `import` of one asks no `load`.
 */
function hookOnDemand({ resolve, note, read }: Shared): void {
  const held = new Set<string>();
  /** The addresses of the refused files whose load did not come yet. */
  const waiting = new Set<string>();
  /** Those that a `require` waits for: when it fails at its link, Node can forget them. */
  const byRequire = new Set<string>();
  const refused = asked();
  const required = requiring();
  let hook: Registered | undefined;
  const off = (): void => {
    hook?.deregister();
    hook = undefined;
  };
  const load: LoadHook = (url, context, next) => {
    if (!own(url)) return next(url, context);
    const file = fileURLToPath(url);
    // A hook above ours can change the address. The one that waits can be that of another load.
    const exact = waiting.delete(url);
    const waited = exact || [...waiting].some((each) => fileURLToPath(each) === file);
    if (!waited) return next(url, context);
    // The hook comes back for the next refused file, see below.
    off();
    return read(url, file, context, next, () => {
      // A second `import` before the code runs would leave a hook that no load takes.
      // A changed address is not one a `resolve` gave: nothing is known of it.
      if (exact && !byRequire.delete(url)) held.add(url);
      // On line 1, so that the lines of the errors stay.
      return `import.meta.resolve("${RUNS}");`;
    });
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
  const wait = (url: string, sync: boolean): void => {
    // A `require` asks `load` again for a file that Node holds.
    if (!sync && held.has(url)) return;
    if (sync) byRequire.add(url);
    else byRequire.delete(url);
    waiting.add(url);
    // An old Node resolves all the imports, then loads them one after the other, a microtask each:
    // so the hook is never there for the file next to a refused one.
    if (sync) on();
    else queueMicrotask(on);
    setImmediate(drop);
  };
  hookNode({
    resolve(specifier, context, next) {
      if (specifier === RUNS) {
        held.add(context.parentURL ?? "");
        return { url: "node:module", shortCircuit: true };
      }
      const found = resolve(specifier, context, next);
      const sync = required(found.url, context);
      if (!own(found.url)) return found;
      const file = fileURLToPath(found.url);
      const time = note(file, { url: found.url, sync });
      if (/\.m?ts$/.test(file) && refused(file, time)) wait(found.url, sync);
      return found;
    },
  });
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
  const shared: Shared = {
    resolve(specifier, context, next) {
      const { parentURL } = context;
      // The mark is there before a hook notes the address.
      const given = (found: Found): Found => mark(handDown(found, parentURL), specifier, parentURL);
      try {
        return given(next(specifier, context));
      } catch (first) {
        if (!MISS.test(codeOf(first))) throw first;
        if (!/^\.\.?(\/|$)/.test(specifier) || !parentURL || !own(parentURL)) throw first;
        const found = standsFor(specifier, parentURL);
        if (found === undefined) throw first;
        spoke();
        return given(next(found, context));
      }
    },
    note(file, asked) {
      const time = stat(file)?.mtimeMs;
      for (const { files } of reads) if (!asked || !files.has(file)) files.set(file, time);
      hold(file, time, asked);
      return time;
    },
    read(url, file, context, next, starts) {
      let source: string;
      try {
        const given = next(url, context);
        const text = given.source;
        // A format that is not TypeScript was stripped by another hook.
        const done = !(given.format ?? "typescript").endsWith("typescript");
        if (done || text === null || text === undefined) return given;
        source = typeof text === "string" ? text : new TextDecoder().decode(text);
        if (!refuses(source)) return given;
      } catch (error) {
        // With no `"type"` in the `package.json`, Node strips here to know the format.
        if (!unstrippable(error)) throw error;
        source = readFileSync(file, "utf8");
      }
      spoke();
      const body = transformed(file, source);
      const code = `${starts?.() ?? ""}${body}`;
      return { format: "module", source: code, shortCircuit: true };
    },
  };
  if (satisfies(process.versions.node, OLD)) {
    hookOnDemand(shared);
    return;
  }
  hookNode({
    resolve: shared.resolve,
    load(url, context, next) {
      if (!own(url)) return next(url, context);
      const file = fileURLToPath(url);
      shared.note(file);
      return /\.m?ts$/.test(file) ? shared.read(url, file, context, next) : next(url, context);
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
