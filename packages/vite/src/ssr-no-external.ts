import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ResolvedConfig } from "vite";
import { ENGINE_ENTRIES } from "./pipeline/canonical.js";

const CORE = "@gwenjs/core";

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

/** True when `source` holds a quoted engine entry id of the table (`"#gwen/system"`). */
function namesEngineEntry(source: string): boolean {
  return ENGINE_ENTRIES.some((entry) =>
    QUOTES.some((quote) => source.includes(`${quote}${entry.id}${quote}`)),
  );
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** True when the manifest of `dir` lists `@gwenjs/core` in `peerDependencies`. */
function peersOnCore(dir: string): boolean {
  try {
    const manifest: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    if (typeof manifest !== "object" || manifest === null) return false;
    const peers: unknown = "peerDependencies" in manifest ? manifest.peerDependencies : undefined;
    return typeof peers === "object" && peers !== null && CORE in peers;
  } catch {
    return false;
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
function importsEngineEntry(dir: string): boolean {
  for (const entry of unlessGone(() => readdirSync(dir, { withFileTypes: true }), [])) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && importsEngineEntry(path)) return true;
    } else if (entry.isFile() && (entry.name.endsWith(".js") || entry.name.endsWith(".mjs"))) {
      if (namesEngineEntry(unlessGone(() => readFileSync(path, "utf8"), ""))) return true;
    }
  }
  return false;
}

/** `dir` is a plugin package of the project: it peers on core and one of its files imports `#gwen/<x>`. */
function isEnginePlugin(dir: string): boolean {
  return peersOnCore(dir) && importsEngineEntry(dir);
}

/**
 * Names of the packages of `<root>/node_modules` (top level and `@scope/*`, links followed) that peer
 * on `@gwenjs/core` and import an engine entry. Node cannot load them natively: `#gwen/<x>` is not in
 * their `imports`. The SSR config bundles them so the build plugin resolves the entry.
 * Never `@gwenjs/core`: bundling it hides its `wasm/` directory.
 */
export function enginePluginPackages(root: string): string[] {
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
      if (isEnginePlugin(dir)) found.push(name);
      continue;
    }
    for (const inner of unlessGone(() => readdirSync(dir), [])) {
      const scoped = `${name}/${inner}`;
      if (scoped === CORE) continue;
      if (isDirectory(join(dir, inner)) && isEnginePlugin(join(dir, inner))) found.push(scoped);
    }
  }
  return found.sort();
}
