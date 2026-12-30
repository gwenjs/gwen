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

/** A specifier of a built file, as an entry reaches it. */
interface Reach {
  /** Path from the package root. */
  readonly file: string;
  readonly specifier: string;
  readonly line: number;
  /** Behind an `import()`, on this line or on the way to the file. */
  readonly dynamic: boolean;
  /** A `/// <reference types>` line. */
  readonly reference: boolean;
}

/** The imports and the `/// <reference types>` of a built file; none when it is missing. */
async function sitesOf(full: string, file: string): Promise<readonly Reach[]> {
  const text = await readTextIfPresent(full);
  if (text === undefined) return [];
  const source = parseSource({ full, relative: file }, text);
  const references = source.typeReferenceDirectives.map((reference) => ({
    file,
    specifier: reference.fileName,
    line: source.getLineAndCharacterOfPosition(reference.pos).line + 1,
    dynamic: false,
    reference: true,
  }));
  const imports = scanImports(source).map((site) => ({ ...site, file, reference: false }));
  return [...references, ...imports];
}

/** The file of the package that a relative specifier stands for: a `.d.ts` leads to a `.d.ts`. */
async function resolveFile(
  root: string,
  from: string,
  specifier: string,
): Promise<string | undefined> {
  const target = path.resolve(path.dirname(from), specifier);
  const index = path.join(target, "index");
  const declaration = DECLARATION.test(from);
  const candidates = declaration
    ? [target, target.replace(/\.([cm]?)[jt]s$/, ".d.$1ts"), `${target}.d.ts`, `${index}.d.ts`]
    : [target, `${target}.js`, `${target}.mjs`, `${index}.js`];
  const wanted = declaration ? DECLARATION : SCRIPT;
  for (const file of candidates) {
    if (!wanted.test(file) || path.relative(root, file).startsWith("..")) continue;
    const isFile = await stat(file).then(
      (info) => info.isFile(),
      () => false,
    );
    if (isFile) return file;
  }
  return undefined;
}

/**
 * The specifiers, relative paths aside, that `entries` reach. A file is read once behind an
 * `import()` and once without.
 */
async function reachedFrom(root: string, entries: readonly string[]): Promise<readonly Reach[]> {
  const queue: { readonly full: string; readonly dynamic: boolean }[] = [];
  const seen = new Set<string>();
  const enqueue = (full: string, dynamic: boolean): void => {
    const key = `${String(dynamic)} ${full}`;
    if (seen.has(key)) return;
    seen.add(key);
    queue.push({ full, dynamic });
  };
  for (const full of entries) enqueue(full, false);

  const reached: Reach[] = [];
  // The queue grows while it is read: the closest files come first.
  for (const { full, dynamic } of queue) {
    const file = path.relative(root, full).split(path.sep).join("/");
    for (const site of await sitesOf(full, file)) {
      const behind = dynamic || site.dynamic;
      if (!RELATIVE.test(site.specifier)) {
        reached.push({ ...site, dynamic: behind });
        continue;
      }
      const next = await resolveFile(root, full, site.specifier);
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
 * The entries of `exports` with their built files, without the patterns (`*`). An entry that names
 * no types file has the ones beside its scripts, as TypeScript reads them.
 */
function entriesOf(root: string, exportsValue: unknown) {
  if (!isRecord(exportsValue)) return [];
  const sugar = !Object.keys(exportsValue).some((key) => key.startsWith("."));
  return Object.entries(sugar ? { ".": exportsValue } : exportsValue)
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
  const none = id.startsWith("#") || URL_SCHEME.test(id) || isBuiltin(id) || path.isAbsolute(id);
  const name = none ? undefined : packageOf(id);
  return name === own ? undefined : name;
}

/** The name of the package, what it declares and its optional peers. */
function declaredBy(manifest: unknown) {
  const fields = isRecord(manifest) ? manifest : {};
  const keys = (value: unknown): string[] => (isRecord(value) ? Object.keys(value) : []);
  const meta = isRecord(fields.peerDependenciesMeta) ? fields.peerDependenciesMeta : {};
  const peers = keys(fields.peerDependencies);
  const optional = peers.filter((peer) => {
    const about = meta[peer];
    return isRecord(about) && about.optional === true;
  });
  return {
    name: typeof fields.name === "string" ? fields.name : "",
    packages: new Set([...peers, ...keys(fields.dependencies)]),
    optionalPeers: new Set(optional),
  };
}

/** One finding per package or contract that the entry `subpath` may not reach. */
function faultsOf(
  declared: ReturnType<typeof declaredBy>,
  subpath: string,
  scripts: readonly Reach[],
  types: readonly Reach[],
): ConformanceFinding[] {
  const faults = new Map<string, ConformanceFinding>();
  const add = (
    key: string,
    { file, line }: Reach,
    fault: string,
    hint: string,
    code: ConformanceFinding["code"] = ConformanceErrorCodes.KIT_ENTRY,
  ): void => {
    if (!faults.has(key))
      faults.set(key, { code, message: `${fault} in ${file}`, hint, file, line });
  };

  for (const site of [...scripts, ...types]) {
    const name = askedPackage(site.specifier, declared.name);
    if (name === undefined || declared.packages.has(name)) continue;
    if (site.reference && declared.packages.has(`@types/${name}`)) continue;
    add(
      `undeclared ${name}`,
      site,
      `entry "${subpath}" reaches ${name}, not declared in peerDependencies or dependencies,`,
      `Add "${name}" to dependencies or peerDependencies, or remove the import.`,
      ConformanceErrorCodes.IMPORT_UNDECLARED,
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
