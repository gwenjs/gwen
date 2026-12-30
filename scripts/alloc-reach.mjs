// The repository packages that the allocation benches run. The CI filter `alloc` must hold each.
// Reads text only: the script tests also run without `node_modules`.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

// A comment that starts its line, then a comment after a comma or a brace of an import list.
const COMMENTS = /^[ \t]*(?:\/\*[\s\S]*?\*\/|\/\/.*)|(?<=[,{}])[ \t]*\/\/.*/gm;
// `import ... from "x"`, `export ... from "x"` and `import "x"`, without `import type`.
const STATIC =
  /^[ \t]*(?:import|export)\b(?![ \t]+type[ \t{*])(?:([^"';]*?)\bfrom\b)?\s*["']([^"'\n]+)["']/gm;
// `typeof import("x")` is a type: it runs nothing.
const DYNAMIC = /(?<!\btypeof\s+)\bimport\(\s*["']([^"'\n]+)["']/g;
const URLS = /\bnew URL\(\s*["']([^"'\n]+)["']\s*,\s*import\.meta\.url/g;

const isFile = (path) => existsSync(path) && statSync(path).isFile();

/** True for braces that hold `type` names only. */
function typesOnly(clause) {
  const braces = /^\s*\{([^}]*)\}\s*$/.exec(clause)?.[1];
  const names = braces?.split(",").flatMap((name) => name.trim() || []) ?? [];
  return names.length > 0 && names.every((name) => name.startsWith("type "));
}

/** The specifiers a source runs, and the files it names with `new URL`. */
function specifiers(source) {
  const code = source.replace(COMMENTS, "");
  const modules = [
    ...[...code.matchAll(STATIC)].filter(([, clause]) => !typesOnly(clause ?? "")).map((m) => m[2]),
    ...[...code.matchAll(DYNAMIC)].map((m) => m[1]),
  ];
  return { modules, urls: [...code.matchAll(URLS)].map((m) => m[1]) };
}

/** The file of a local specifier: TypeScript sources import `x.js` for `x.ts`. */
function localFile(path) {
  const candidates = [path, path.replace(/\.js$/, ".ts"), `${path}.ts`, join(path, "index.ts")];
  return candidates.find(isFile) ?? path;
}

/**
 * @param {string} root repository root
 * @returns {string[]} sorted folder names under `packages/`
 */
export function allocReach(root) {
  const packages = join(root, "packages");
  const manifests = new Map();
  const folders = new Map();
  const files = [];
  for (const folder of readdirSync(packages)) {
    const manifest = join(packages, folder, "package.json");
    if (isFile(manifest)) {
      const fields = JSON.parse(readFileSync(manifest, "utf8"));
      manifests.set(folder, fields);
      folders.set(fields.name, folder);
    }
    const benches = join(packages, folder, "bench/alloc");
    if (existsSync(benches))
      files.push(
        ...readdirSync(benches, { recursive: true })
          .map((name) => join(benches, name))
          .filter(isFile),
      );
  }
  const reached = new Set();
  const reach = (folder) => {
    if (folder === undefined || reached.has(folder)) return;
    reached.add(folder);
    const { dependencies, peerDependencies } = manifests.get(folder) ?? {};
    for (const name of Object.keys({ ...dependencies, ...peerDependencies }))
      reach(folders.get(name));
  };
  const seen = new Set(files);
  const follow = (path) => {
    const file = localFile(path);
    const [top, folder, part] = relative(root, file).split("/");
    if (top === "packages" && part === "src") reach(folder);
    // A file that only a build writes is not there: its path already counted.
    if (!seen.has(file) && isFile(file)) {
      seen.add(file);
      files.push(file);
    }
  };
  // `files` grows while the loop reads it: each local file is read once.
  for (const file of files) {
    const { modules, urls } = specifiers(readFileSync(file, "utf8"));
    for (const spec of modules) {
      if (spec.startsWith(".")) follow(join(dirname(file), spec));
      else {
        // `#gwen/<x>` stands for a core module.
        const name = spec.startsWith("#gwen/") ? "@gwenjs/core" : spec;
        reach(folders.get(name.split("/").slice(0, 2).join("/")));
      }
    }
    for (const url of urls) follow(join(dirname(file), url));
  }
  return [...reached].sort();
}

/**
 * @param {readonly string[]} reach folder names under `packages/`
 * @param {readonly string[]} globs patterns of a paths filter
 * @returns {string[]} the folders whose sources the patterns do not hold
 */
export function unheldPackages(reach, globs) {
  return reach.filter(
    (name) => !globs.includes(`packages/${name}/src/**`) && !globs.includes(`packages/${name}/**`),
  );
}
