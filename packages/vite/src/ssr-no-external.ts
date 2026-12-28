import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ResolvedConfig } from "vite";
import { entryIds } from "./plugins/engine-entry.js";

const CORE = "@gwenjs/core";
const SCOPE = "@gwenjs/";

type NoExternal = NonNullable<ResolvedConfig["ssr"]>["noExternal"];
type External = NonNullable<ResolvedConfig["ssr"]>["external"];

function matches(entry: string | RegExp): boolean {
  if (typeof entry === "string") return entry === CORE;
  entry.lastIndex = 0; // a /g or /y RegExp is stateful: a second resolve would miss
  return entry.test(CORE);
}

/**
 * True when `ssr.noExternal` makes Vite bundle `@gwenjs/core` into the server output.
 * An `ssr.external` array that lists `@gwenjs/core` wins over `noExternal` (Vite 8
 * `createIsConfiguredAsExternal` tests it first), so it keeps the package external. `external: true`
 * does not: Vite skips the list and reaches the `noExternal` checks.
 */
export function coversCore(noExternal: NoExternal, external: External): boolean {
  if (Array.isArray(external) && external.includes(CORE)) return false;
  if (noExternal === true) return true;
  if (noExternal === undefined) return false;
  return Array.isArray(noExternal) ? noExternal.some(matches) : matches(noExternal);
}

const QUOTES = ['"', "'", "`"];

/** True when `source` holds one of `ids` quoted (`"#gwen/system"`). */
function namesEngineEntry(source: string, ids: readonly string[]): boolean {
  return ids.some((id) => QUOTES.some((quote) => source.includes(`${quote}${id}${quote}`)));
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The package names a manifest field lists, none when it is absent or not an object. */
function namesOf(field: unknown): string[] {
  return typeof field === "object" && field !== null ? Object.keys(field) : [];
}

/**
 * The entry ids that make `dir` a plugin package when one of its files names them, from its manifest
 * alone: every id when it peers on core, the contract ones when it only lists a `@gwenjs/*` package.
 * None means that no file of `dir` has to be read.
 */
function idsToFind(dir: string, ids: readonly string[]): readonly string[] {
  try {
    const manifest: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    if (typeof manifest !== "object" || manifest === null) return [];
    const peers = namesOf("peerDependencies" in manifest ? manifest.peerDependencies : undefined);
    if (peers.includes(CORE)) return ids;
    const listed = [
      ...namesOf("dependencies" in manifest ? manifest.dependencies : undefined),
      ...peers,
      ...namesOf("devDependencies" in manifest ? manifest.devDependencies : undefined),
    ];
    if (!listed.some((name) => name.startsWith(SCOPE))) return [];
    const core = entryIds();
    return ids.filter((id) => !core.includes(id));
  } catch {
    return [];
  }
}

/** True when `error` says the path is gone: removed, or one of its folders became a file. */
function isGone(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  return error.code === "ENOENT" || error.code === "ENOTDIR";
}

/**
 * The result of `read`, or `gone` when its path went away after the listing that named it: a linked
 * package can change while it is read. Every other error goes up.
 */
function unlessGone<T>(read: () => T, gone: T): T {
  try {
    return read();
  } catch (error) {
    if (isGone(error)) return gone;
    throw error;
  }
}

/** True when a `.js` or `.mjs` file under `dir` (nested `node_modules` skipped) names an engine entry. */
function importsEngineEntry(dir: string, ids: readonly string[]): boolean {
  for (const entry of unlessGone(() => readdirSync(dir, { withFileTypes: true }), [])) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && importsEngineEntry(path, ids)) return true;
    } else if (entry.isFile() && (entry.name.endsWith(".js") || entry.name.endsWith(".mjs"))) {
      if (
        namesEngineEntry(
          unlessGone(() => readFileSync(path, "utf8"), ""),
          ids,
        )
      )
        return true;
    }
  }
  return false;
}

/** `dir` is a plugin package of the project: one of its files imports an entry it has to resolve. */
function isEnginePlugin(dir: string, ids: readonly string[]): boolean {
  const wanted = idsToFind(dir, ids);
  return wanted.length > 0 && importsEngineEntry(dir, wanted);
}

/**
 * Names of the packages of `<root>/node_modules` (top level and `@scope/*`, links followed) that
 * import an engine entry and peer on `@gwenjs/core`, or import a contract entry and list a
 * `@gwenjs/*` package. Node cannot load them natively: `#gwen/<x>` is not in their `imports`. The SSR config bundles them so the build plugin resolves the entry.
 * Never `@gwenjs/core`: bundling it hides its `wasm/` directory.
 *
 * @param ids - The entry ids of the build. Default: the ones of core.
 */
export function enginePluginPackages(root: string, ids: readonly string[] = entryIds()): string[] {
  const modules = join(root, "node_modules");
  const found: string[] = [];
  let names: string[];
  try {
    names = readdirSync(modules);
  } catch {
    return found;
  }
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const dir = join(modules, name);
    if (!isDirectory(dir)) continue;
    if (!name.startsWith("@")) {
      if (isEnginePlugin(dir, ids)) found.push(name);
      continue;
    }
    for (const inner of unlessGone(() => readdirSync(dir), [])) {
      const scoped = `${name}/${inner}`;
      if (scoped === CORE) continue;
      if (isDirectory(join(dir, inner)) && isEnginePlugin(join(dir, inner), ids))
        found.push(scoped);
    }
  }
  return found.sort();
}
