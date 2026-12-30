import { stat } from "node:fs/promises";
import { isBuiltin } from "node:module";
import path from "node:path";
import { contractEntryNames } from "./contract-entries.js";
import { engineEntryTarget } from "./engine-entries.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { packageOf } from "./imported-packages.js";
import { scanImports } from "./import-sources.js";
import { isRecord } from "./json.js";
import type { PackageContext } from "./package-context.js";
import { parseSource, readTextIfPresent } from "./source-files.js";
import type { ConformanceFinding } from "./types.js";

const SCRIPT = /\.[cm]?js$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const RELATIVE = /^\.\.?(\/|$)/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** One specifier of a built file. */
interface Site {
  readonly specifier: string;
  readonly line: number;
  /** Behind `import()`. */
  readonly dynamic: boolean;
  /** A `/// <reference types>` line. */
  readonly reference: boolean;
}

/** A specifier that is not a relative path, in a file that an entry reaches. */
interface Reach extends Site {
  /** Path from the package root. */
  readonly file: string;
}

/** A code entry of `exports`: its built scripts and declaration files. */
interface Entry {
  readonly subpath: string;
  readonly scripts: readonly string[];
  readonly types: readonly string[];
}

/** What `package.json` declares. */
interface Declared {
  readonly name: string;
  /** `peerDependencies` and `dependencies`. */
  readonly packages: ReadonlySet<string>;
  readonly optionalPeers: ReadonlySet<string>;
}

/** The imports of a built file and its `/// <reference types>`; none when the file is missing. */
async function sitesOf(full: string): Promise<readonly Site[]> {
  const text = await readTextIfPresent(full);
  if (text === undefined) return [];
  const source = parseSource({ full, relative: full }, text);
  const references = source.typeReferenceDirectives.map((reference) => ({
    specifier: reference.fileName,
    line: source.getLineAndCharacterOfPosition(reference.pos).line + 1,
    dynamic: false,
    reference: true,
  }));
  const imports = scanImports(source).map((site) => ({ ...site, reference: false }));
  return [...references, ...imports];
}

/** The files a relative specifier of `from` may stand for: a `.d.ts` leads to a `.d.ts`. */
function candidates(from: string, specifier: string): string[] {
  const target = path.resolve(path.dirname(from), specifier);
  if (!DECLARATION.test(from)) {
    const scripts = [target, `${target}.js`, `${target}.mjs`, path.join(target, "index.js")];
    return scripts.filter((file) => SCRIPT.test(file));
  }
  const sibling = target.replace(/\.([cm]?)[jt]s$/, ".d.$1ts");
  const declarations = [target, sibling, `${target}.d.ts`, path.join(target, "index.d.ts")];
  return declarations.filter((file) => DECLARATION.test(file));
}

/** The first candidate that is a file inside the package. */
async function resolveFile(
  root: string,
  from: string,
  specifier: string,
): Promise<string | undefined> {
  for (const file of candidates(from, specifier)) {
    if (path.relative(root, file).startsWith("..")) continue;
    const found = await stat(file).then(
      (info) => info.isFile(),
      () => false,
    );
    if (found) return file;
  }
  return undefined;
}

/**
 * What `entries` reach through relative imports. A file is read once behind an `import()` and once
 * without: `dynamic` says that the path from the entry has one.
 */
async function reachedFrom(root: string, entries: readonly string[]): Promise<readonly Reach[]> {
  const queue: { readonly file: string; readonly dynamic: boolean }[] = [];
  const seen = new Set<string>();
  const enqueue = (file: string, dynamic: boolean): void => {
    const key = `${String(dynamic)} ${file}`;
    if (seen.has(key)) return;
    seen.add(key);
    queue.push({ file, dynamic });
  };
  for (const file of entries) enqueue(file, false);

  const reached: Reach[] = [];
  // The queue grows while it is read: the closest files come first.
  for (const { file, dynamic } of queue) {
    const relative = path.relative(root, file).split(path.sep).join("/");
    for (const site of await sitesOf(file)) {
      const behind = dynamic || site.dynamic;
      if (!RELATIVE.test(site.specifier)) {
        reached.push({ ...site, file: relative, dynamic: behind });
        continue;
      }
      const next = await resolveFile(root, file, site.specifier);
      if (next !== undefined) enqueue(next, behind);
    }
  }
  return reached;
}

/** Every string target, whatever its conditions. */
function targetsOf(target: unknown): string[] {
  if (typeof target === "string") return [target];
  if (Array.isArray(target)) return target.flatMap(targetsOf);
  return isRecord(target) ? Object.values(target).flatMap(targetsOf) : [];
}

/**
 * The entries of `exports`, without the patterns (`*`). An entry that names no types file has the
 * ones beside its scripts, as TypeScript reads them.
 */
function entriesOf(root: string, exportsValue: unknown): Entry[] {
  if (!isRecord(exportsValue)) return [];
  const sugar = !Object.keys(exportsValue).some((key) => key.startsWith("."));
  const table = sugar ? { ".": exportsValue } : exportsValue;
  return Object.entries(table)
    .filter(([subpath]) => !subpath.includes("*"))
    .map(([subpath, target]) => {
      const files = targetsOf(target).map((file) => path.resolve(root, file));
      const scripts = files.filter((file) => SCRIPT.test(file));
      const types = files.filter((file) => DECLARATION.test(file));
      const beside = scripts.map((file) => file.replace(/\.([cm]?)js$/, ".d.$1ts"));
      return { subpath, scripts, types: types.length > 0 ? types : beside };
    });
}

/** The package a specifier asks for: none for a built-in, a URL, a `#` alias or the package itself. */
function askedPackage(specifier: string, own: string): string | undefined {
  const id = engineEntryTarget(specifier) ?? specifier;
  if (id.startsWith("#") || URL_SCHEME.test(id) || isBuiltin(id) || path.isAbsolute(id)) {
    return undefined;
  }
  const name = packageOf(id);
  return name === own ? undefined : name;
}

function declaredBy(manifest: unknown): Declared {
  const fields = isRecord(manifest) ? manifest : {};
  const keys = (value: unknown): string[] => (isRecord(value) ? Object.keys(value) : []);
  const meta = isRecord(fields.peerDependenciesMeta) ? fields.peerDependenciesMeta : {};
  const peers = keys(fields.peerDependencies);
  const optionalPeers = peers.filter((peer) => {
    const about = meta[peer];
    return isRecord(about) && about.optional === true;
  });
  return {
    name: typeof fields.name === "string" ? fields.name : "",
    packages: new Set([...peers, ...keys(fields.dependencies)]),
    optionalPeers: new Set(optionalPeers),
  };
}

/** One finding per package or contract that the entry `subpath` may not reach. */
function faultsOf(
  declared: Declared,
  subpath: string,
  scripts: readonly Reach[],
  types: readonly Reach[],
): ConformanceFinding[] {
  const faults = new Map<string, ConformanceFinding>();
  const add = (
    key: string,
    site: Reach,
    code: ConformanceFinding["code"],
    fault: string,
    hint: string,
  ): void => {
    if (faults.has(key)) return;
    const message = `${fault} in ${site.file}`;
    faults.set(key, { code, message, hint, file: site.file, line: site.line });
  };

  for (const site of [...scripts, ...types]) {
    const name = askedPackage(site.specifier, declared.name);
    if (name === undefined || declared.packages.has(name)) continue;
    if (site.reference && declared.packages.has(`@types/${name}`)) continue;
    add(
      `undeclared ${name}`,
      site,
      ConformanceErrorCodes.IMPORT_UNDECLARED,
      `entry "${subpath}" reaches ${name}, not declared in peerDependencies or dependencies,`,
      `Add "${name}" to dependencies or peerDependencies, or remove the import.`,
    );
  }
  if (subpath !== ".") return [...faults.values()];

  for (const site of scripts) {
    if (site.reference) continue;
    const { specifier } = site;
    if (contractEntryNames(specifier) !== undefined) {
      add(
        specifier,
        site,
        ConformanceErrorCodes.KIT_ENTRY,
        `entry "." reaches the renderer contract ${specifier}`,
        `Move the code that imports "${specifier}" to another entry, such as "./look".`,
      );
      continue;
    }
    const name = askedPackage(specifier, declared.name);
    if (site.dynamic || name === undefined || !declared.optionalPeers.has(name)) continue;
    add(
      name,
      site,
      ConformanceErrorCodes.KIT_ENTRY,
      `entry "." loads the optional peer ${name} with a static import`,
      `Load "${name}" with import(), move the import out of ".", or make the peer required.`,
    );
  }
  for (const site of types) {
    const name = askedPackage(site.specifier, declared.name);
    if (name === undefined || !declared.optionalPeers.has(name)) continue;
    add(
      name,
      site,
      ConformanceErrorCodes.KIT_ENTRY,
      `the types of entry "." name the optional peer ${name}`,
      `Move the type of "${name}" out of ".", or make the peer required.`,
    );
  }
  return [...faults.values()];
}

/**
 * The built graph of a kit: what each code entry of `exports` reaches, in its scripts and in its
 * types. Every entry asks only for declared packages. `.` loads no optional peer with a static
 * import, names none in its types and reaches no renderer contract.
 */
export async function checkKitEntries(
  context: PackageContext,
): Promise<readonly ConformanceFinding[]> {
  const root = path.resolve(context.root);
  const declared = declaredBy(context.manifest);
  const exportsValue = isRecord(context.manifest) ? context.manifest.exports : undefined;
  const faults = await Promise.all(
    entriesOf(root, exportsValue).map(async ({ subpath, scripts, types }) =>
      faultsOf(declared, subpath, await reachedFrom(root, scripts), await reachedFrom(root, types)),
    ),
  );
  return faults.flat();
}
