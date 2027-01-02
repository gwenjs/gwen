/**
 * @file Reads a file of the user: `gwen.config.ts`, or the `./module` entry of a package.
 * Node.js only.
 *
 * Node reads it first, and jiti after any error of Node. Node alone cannot read an import with no
 * extension, `./x.js` written for `x.ts`, or an enum. jiti alone would give a linked `.ts` kit two
 * copies: it hands an ESM `.js` file to Node, which then reads the kit that file brings.
 * The hooks of `node-fallback.ts` read those three for Node.
 *
 * A reload reads again what jiti read outside `node_modules`, and what imports it. A script config,
 * with the files of its game, Node reads again at a new address (`node-fallback.ts`). What else Node
 * read stays for the life of the process, and `changedSinceRead` names what was saved since.
 *
 * Limit: a file that Node held before the hooks were installed is not known. A saved kit starts no
 * reload: the line comes at the next one.
 *
 * Limit: an old Node cannot tell `import.meta.resolve` from `import()`: a file only asked by the
 * first can be named.
 *
 * Limit: the walk after a read never enters a package of the framework (`@gwenjs/`). A person who
 * changes the sources of a linked one restarts `gwen dev`.
 *
 * Limit: a CommonJS file that somebody else first requires while jiti reads counts as read by
 * jiti, so a reload can run it again.
 */

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { types } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createJiti } from "jiti";
import {
  heldByNode,
  homeOf,
  isLocal,
  newAddress,
  nodeFallback,
  requireCache as cache,
  whileJitiReads,
  type Read,
} from "./node-fallback";

/**
 * A module of one line: its `import()` is the one of Node, even where a tool transforms this file
 * and puts its own `import()` in place (Vitest on the sources), which would read every file.
 */
const NODE_IMPORT = "data:text/javascript,export default (url) => import(url)";

/** The files of each config that Node read with the hook, with the time each had. */
const hooked = new Map<string, Read["files"]>();

/** What our reads by jiti added to the cache of `require`, each with the time of its file then. */
const ours = new Map<string, number | undefined>();

/** The files that Node loaded at the reads of each config. A failed read keeps them. */
const required = new Map<string, Set<string>>();

async function readByNode(address: string): Promise<unknown> {
  const own: { readonly default: (url: string) => Promise<unknown> } = await import(
    /* @vite-ignore */ NODE_IMPORT
  );
  return own.default(address);
}

function timeOf(file: string): number | undefined {
  return statSync(file, { throwIfNoEntry: false })?.mtimeMs;
}

function outsideNodeModules(file: string): boolean {
  return !file.replaceAll("\\", "/").includes("/node_modules/");
}

/** A specifier in the text of a file. A false hit only adds a file to watch. */
const SPECIFIER = /\b(?:from|import|require)\s*\(?\s*["'](?!@gwenjs\/|node:)([^"'\n]+)["']/g;

/**
 * `noted`, and the files that `file` and they name in their text, outside `node_modules`: Node asks
 * its hooks nothing for what a module it already holds imports. The time the hook noted is kept.
 * A file of `framework` keeps its time, and its text is not read.
 */
function withNamed(file: string, { files: noted, framework }: Read): Read["files"] {
  const jiti = createJiti(file, { fsCache: false });
  const files = new Set([file, ...noted.keys()]);
  const times: Read["files"] = new Map();
  for (const each of files) {
    try {
      times.set(each, timeOf(each));
      const parentURL = pathToFileURL(each).href;
      if (framework.has(parentURL)) continue;
      for (const [, specifier = ""] of readFileSync(each, "utf8").matchAll(SPECIFIER)) {
        const url = jiti.esmResolve(specifier, { try: true, parentURL });
        const named = url?.startsWith("file:") ? fileURLToPath(url) : undefined;
        if (named !== undefined && outsideNodeModules(named)) files.add(named);
      }
    } catch {
      // A folder, or a file with no right to read: it alone is skipped, the config is good.
    }
  }
  return new Map([...times, ...noted]);
}

/** `text`, when given, is read in place of `file`: jiti else gives what Node holds. */
async function readByJiti(file: string, interopDefault: boolean, text?: string): Promise<unknown> {
  const before = new Set(Object.keys(cache));
  try {
    const jiti = createJiti(file, { fsCache: false, moduleCache: true, interopDefault });
    if (text === undefined) return await jiti.import(file);
    return await jiti.evalModule(text, { filename: file, async: true, forceTranspile: true });
  } finally {
    for (const key of Object.keys(cache)) {
      if (before.has(key)) continue;
      const time = timeOf(key);
      ours.set(key, time);
      // Read again: a later save is compared with this read.
      const noted = heldByNode().get(key);
      if (noted) noted.time = time;
    }
  }
}

/**
 * The files outside `node_modules` that Node holds and that were saved since it, or jiti, read them.
 * A change is given once. A file that is gone is not given.
 *
 * @internal The line of a reload of `@gwenjs/vite`.
 */
export function changedSinceRead(): string[] {
  const changed: string[] = [];
  for (const [file, noted] of heldByNode()) {
    if (!noted.loaded && !(file in cache)) continue;
    const time = timeOf(file);
    if (time === undefined || time === noted.time) continue;
    noted.time = time;
    changed.push(file);
  }
  return changed;
}

/** Removes from the cache what a reload reads again. A published package keeps its one copy. */
function forget(): void {
  const gone = new Set([...ours.keys()].filter(outsideNodeModules));
  for (let size = -1; size !== gone.size; ) {
    size = gone.size;
    for (const key of ours.keys()) {
      if (cache[key]?.children.some((child) => gone.has(child.filename))) gone.add(key);
    }
  }
  for (const key of gone) {
    delete cache[key];
    ours.delete(key);
  }
}

/** True when a file that jiti read outside `node_modules` changed since. */
function changedOnDisk(): boolean {
  return [...ours].some(([file, time]) => outsideNodeModules(file) && timeOf(file) !== time);
}

/** The time of each script config when Node read it at its plain address. */
const plainReads = new Map<string, number | undefined>();

/** True when Node holds at the plain address of `config` another text than the saved one. */
function savedSince(config: string): boolean {
  const time = timeOf(config);
  if (!plainReads.has(config)) plainReads.set(config, time);
  return plainReads.get(config) !== time;
}

/** The files that a `require` was seen to hold. A failed read takes them out of the cache. */
const commonJs = new Set<string>();

/**
 * Takes out of the cache of `require` the config and the files of its game that it loaded. Gives the
 * address at which Node takes the config for a new file, and `load`, to run before the `import` of it:
 * it requires again those that are CommonJS. An `import` alone gives `{}` on Node 26 for
 * `module.exports = { v: require(x) }` once `x` left the cache.
 */
function readAnew(config: string): { readonly address: string; readonly load: () => void } {
  const real = realpathSync(config);
  const home = homeOf(real);
  const files = new Set([real, ...(required.get(config) ?? [])]);
  // A `Set` gives also what is added while it is read, each file once: a cycle ends.
  for (const file of files) {
    for (const { filename } of cache[file]?.children ?? []) {
      if (isLocal(filename, home)) files.add(filename);
    }
    // Node has one address for an ES module that a `require` took: kept, so the line names it.
    if (!isLocal(file, home) || types.isModuleNamespaceObject(cache[file]?.exports)) continue;
    if (file in cache) commonJs.add(file);
    delete cache[file];
  }
  const load = (): void => {
    const again = createRequire(real);
    for (const file of files) {
      if (!commonJs.has(file) || !existsSync(file)) continue;
      try {
        again(file);
      } catch (error) {
        // A file that the saved config takes no more can be broken: the `import` says the others.
        if (file === real) throw error;
      }
    }
  };
  return { address: newAddress(real, home), load };
}

function textOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Reads the user file `file`. With `config` it is `gwen.config.ts`; else it is the entry of a
 * package, given in the shape Node gives. When the last reader fails, `failed` gives the error to
 * throw: `told` is the one of jiti, `cause` the one of Node when its text is not the same.
 *
 * @internal Shared by `@gwenjs/app` and `@gwenjs/vite`.
 */
export async function importUserFile(
  file: string,
  failed: (told: unknown, cause: unknown) => unknown,
  config?: { readonly fresh: boolean },
): Promise<unknown> {
  const path = resolve(file);
  const reads = nodeFallback();
  const byJiti = async (node?: { readonly error: unknown }, text?: string): Promise<unknown> => {
    try {
      return await readByJiti(path, config !== undefined, text);
    } catch (told) {
      const cause = node && textOf(node.error) !== textOf(told) ? node.error : told;
      throw failed(told, cause);
    }
  };
  const script = config !== undefined && /\.[mc]?js$/.test(path);
  // A script config that Node reads again: asked fresh, or saved since. Node holds it for good.
  const again = script && (config.fresh || savedSince(path));
  if (config?.fresh) {
    forget();
    if (!again) return byJiti();
  } else {
    // An entry jiti holds is the one the config runs. The config itself always asks Node first: a
    // second load gives the first value.
    if (config === undefined && ours.has(path)) return byJiti();
    // A restart of Vite can run a new `gwen()`, which asks for no `fresh`: a changed file is still
    // read again, whoever reads the config now.
    if (config !== undefined && changedOnDisk()) forget();
    // Once such a file changes, jiti reads the config for good: its time stays another than this one.
    const held = config && !again ? hooked.get(path) : undefined;
    if (held && [...held].some(([each, time]) => timeOf(each) !== time)) return byJiti();
  }
  const { address, load } = again
    ? readAnew(path)
    : { address: pathToFileURL(path).href, load: undefined };
  const read: Read = { files: new Map(), framework: new Set(), spoke: false };
  if (config) reads.add(read);
  try {
    load?.();
    return await readByNode(address);
  } catch (error) {
    // Node read the saved text: jiti takes it too, and not what Node holds of the file.
    const text = again ? readFileSync(path, "utf8") : undefined;
    return await whileJitiReads(address, () => byJiti({ error }, text));
  } finally {
    reads.delete(read);
    if (config) required.set(path, new Set([...(required.get(path) ?? []), ...read.files.keys()]));
    if (read.spoke) hooked.set(path, withNamed(path, read));
  }
}
