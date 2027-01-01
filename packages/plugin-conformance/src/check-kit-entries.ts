import { stat } from "node:fs/promises";
import { isBuiltin } from "node:module";
import path from "node:path";
import { checkKitModule } from "./check-kit-module.js";
import { contractEntryNames } from "./contract-entries.js";
import { engineEntryTarget } from "./engine-entries.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { packageOf } from "./imported-packages.js";
import { scanImports } from "./import-sources.js";
import type { ImportSite } from "./import-sources.js";
import { bySpecificity, hasEntry, matchesPattern } from "./installed-package.js";
import { isRecord } from "./json.js";
import type { PackageContext } from "./package-context.js";
import { parseSource, readDirectory, readTextIfPresent } from "./source-files.js";
import type { ConformanceFinding } from "./types.js";

const SCRIPT = /\.[cm]?js$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const RELATIVE = /^\.\.?(\/|$)/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/** A package of the engine that `./module` may bring for itself. */
const ENGINE_BASE: ReadonlySet<string> = new Set(
  ["core", "kit", "schema", "math"].map((name) => `@gwenjs/${name}`),
);

/** A specifier of a built file, as an entry reaches it: `file` is from the package root. */
type Reach = Pick<ImportSite, "specifier" | "line" | "dynamic"> & {
  readonly file: string;
  readonly reference: boolean;
};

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
 * What `entries` reach, relative paths aside: a file is read once behind `import()`, once without.
 * `follow` gives what an alias stands for, a file of the package as an absolute path. Each file
 * read is added to `read`.
 */
async function reachedFrom(
  root: string,
  entries: readonly string[],
  follow: (specifier: string) => readonly string[] = () => [],
  read: Set<string> = new Set(),
): Promise<readonly Reach[]> {
  // A Map read while it grows: one visit per file and mode, the closest files first.
  const queue = new Map<string, { readonly full: string; readonly dynamic: boolean }>();
  const enqueue = (full: string, dynamic: boolean) =>
    queue.set(`${String(dynamic)} ${full}`, { full, dynamic });
  for (const full of entries) enqueue(full, false);

  const reached: Reach[] = [];
  for (const { full, dynamic } of queue.values()) {
    read.add(full);
    const file = path.relative(root, full).split(path.sep).join("/");
    for (const site of await sitesOf(full, file)) {
      const behind = dynamic || site.dynamic;
      const aliased = follow(site.specifier);
      for (const specifier of aliased.length > 0 ? aliased : [site.specifier]) {
        if (!RELATIVE.test(specifier) && !path.isAbsolute(specifier)) {
          reached.push({ ...site, specifier, dynamic: behind });
          continue;
        }
        const next = await resolveFile(root, full, specifier);
        if (next !== undefined) enqueue(next, behind);
      }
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

/** What a `#` alias of `imports` stands for: a file of the package, or a package. */
function aliasesOf(root: string, imports: unknown): (specifier: string) => readonly string[] {
  const table = isRecord(imports) ? imports : {};
  const keys = Object.keys(table).sort(bySpecificity);
  return (specifier) => {
    if (!specifier.startsWith("#")) return [];
    const key = Object.hasOwn(table, specifier)
      ? specifier
      : keys.find((each) => matchesPattern(each, specifier));
    if (key === undefined) return [];
    const [prefix = "", suffix = ""] = key.split("*");
    const part = specifier.slice(prefix.length, specifier.length - suffix.length);
    return targetsOf(table[key]).map((target) => {
      const named = target.replaceAll("*", part);
      return named.startsWith("./") ? path.resolve(root, named) : named;
    });
  };
}

/** The types file that sits beside a script. */
function besideTypes(script: string): string {
  return script.replace(/\.([cm]?)js$/, ".d.$1ts");
}

/** Every file of the package, `node_modules` and `.git` aside. */
async function filesUnder(directory: string): Promise<readonly string[]> {
  const found = await Promise.all(
    (await readDirectory(directory)).map(async (entry) => {
      const full = path.join(directory, entry.name);
      if (!entry.isDirectory()) return [full];
      return ["node_modules", ".git"].includes(entry.name) ? [] : filesUnder(full);
    }),
  );
  return found.flat();
}

/**
 * The built files that the patterns (`*`) of `exports` give, with the types beside each script. A
 * file that only a subpath excluded by a `null` pattern would name is none of them.
 */
async function patternFiles(root: string, exportsValue: unknown): Promise<readonly string[]> {
  if (!isRecord(exportsValue)) return [];
  const patterns = Object.entries(exportsValue)
    .filter(([subpath]) => subpath.includes("*"))
    .flatMap(([key, value]) =>
      targetsOf(value).map((target) => {
        const [head = "", ...rest] = target
          .split("*")
          .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
        // Every `*` of a target stands for the same text, the one of the subpath.
        // The group keeps a digit that follows out of the back-reference: `\\13` is not `\\1`, `3`.
        const tail = rest.length === 0 ? "" : `(.*)${rest.join("(?:\\1)")}`;
        return { key, match: new RegExp(`^${head}${tail}$`) };
      }),
    );
  if (patterns.length === 0) return [];
  const exported = (named: string): boolean =>
    patterns.some(({ key, match }) => {
      const found = match.exec(named);
      if (found === null) return false;
      // A target with no `*` names one file for the whole pattern.
      const subpath = key.replace("*", () => found[1] ?? "*");
      return hasEntry({ exports: exportsValue }, subpath.split("/").slice(1));
    });
  const files = (await filesUnder(root)).filter((file) => {
    const named = `./${path.relative(root, file).split(path.sep).join("/")}`;
    const code = SCRIPT.test(file) || DECLARATION.test(file);
    return code && exported(named);
  });
  return [...files, ...files.filter((file) => SCRIPT.test(file)).map(besideTypes)];
}

/**
 * The built files of each subpath of `exports`, patterns (`*`) aside. An entry that names no types
 * file has the ones beside its scripts.
 */
function entriesOf(root: string, exportsValue: unknown) {
  if (!isRecord(exportsValue)) return [];
  return Object.entries(exportsValue)
    .filter(([subpath]) => !subpath.includes("*"))
    .map(([subpath, target]) => {
      const files = targetsOf(target).map((file) => path.resolve(root, file));
      const scripts = files.filter((file) => SCRIPT.test(file));
      const types = files.filter((file) => DECLARATION.test(file));
      return { subpath, scripts, types: types.length > 0 ? types : scripts.map(besideTypes) };
    });
}

/** Every built script that `exports` reaches, its patterns and the `#` aliases included, by path. */
export async function reachedScripts(
  root: string,
  manifest: Record<string, unknown>,
): Promise<readonly string[]> {
  const entries = [
    ...entriesOf(root, manifest.exports).flatMap((each) => each.scripts),
    ...(await patternFiles(root, manifest.exports)).filter((file) => SCRIPT.test(file)),
  ];
  const read = new Set<string>();
  await reachedFrom(root, entries, aliasesOf(root, manifest.imports), read);
  return [...read].sort();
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
  const optional = new Set(
    peers.filter((peer) => isRecord(meta[peer]) && meta[peer].optional === true),
  );
  const dependencies = keys(fields.dependencies);
  return {
    name: typeof fields.name === "string" ? fields.name : "",
    packages: new Set([...peers, ...dependencies]),
    optionalPeers: optional,
    required: new Set([...peers.filter((peer) => !optional.has(peer)), ...dependencies]),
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
  // The first static import of each optional peer.
  const loaded = new Map<string, Reach>();
  for (const site of scripts) {
    if (site.reference || site.dynamic) continue;
    const name = askedPackage(site.specifier, declared.name);
    if (name === undefined || !declared.optionalPeers.has(name) || loaded.has(name)) continue;
    loaded.set(name, site);
  }
  if (subpath === "." || subpath === "./module") {
    for (const [name, site] of loaded) {
      add(
        name,
        site,
        `entry "${subpath}" loads the optional peer ${name} with a static import`,
        `Load "${name}" with import(), move the import out of "${subpath}", or make the peer required.`,
      );
    }
  } else {
    const names = [...loaded.keys()].sort();
    const first = loaded.get(names[0] ?? "");
    if (first !== undefined && names.length > 1) {
      add(
        "peers",
        first,
        `entry "${subpath}" needs ${names.length} optional peers (${names.join(", ")}) with static imports`,
        "Load the peers with import(), give each entry one optional peer, or make a peer required.",
      );
    }
  }
  if (subpath !== ".") return [...faults.values()];

  for (const site of scripts) {
    const { specifier } = site;
    if (site.reference || contractEntryNames(specifier) === undefined) continue;
    add(
      specifier,
      site,
      `entry "." reaches the renderer contract ${specifier}`,
      `Move the code that imports "${specifier}" to another entry, such as "./look".`,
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

/** What `./module` brings, against what the code of the kit imports: every other entry. */
async function broughtFaults(
  root: string,
  manifest: Record<string, unknown>,
  declared: ReturnType<typeof declaredBy>,
  entries: ReturnType<typeof entriesOf>,
): Promise<readonly ConformanceFinding[]> {
  const own = entries.find((entry) => entry.subpath === "./module");
  if (own === undefined) return [];
  const follow = aliasesOf(root, manifest.imports);
  const aside = new Set([...own.scripts, ...own.types]);
  const code = [
    ...entries.filter((entry) => entry !== own).flatMap((each) => [...each.scripts, ...each.types]),
    ...(await patternFiles(root, manifest.exports)).filter((file) => !aside.has(file)),
  ];
  const reached = await reachedFrom(root, code, follow);
  const used = new Set(reached.map((site) => askedPackage(site.specifier, declared.name)));
  const imports = (await reachedFrom(root, own.scripts, follow)).filter((site) => {
    const module = `${askedPackage(site.specifier, declared.name)}/module`;
    return !site.reference && !site.dynamic && site.specifier === module;
  });
  const unused = (name: string): boolean =>
    declared.required.has(name) && !ENGINE_BASE.has(name) && !used.has(name);
  return checkKitModule({ root, script: own.scripts[0], imports, unused });
}

/** The built graph of a kit: what each code entry of `exports` reaches, in scripts and in types. */
export async function checkKitEntries(
  context: PackageContext,
): Promise<readonly ConformanceFinding[]> {
  const root = path.resolve(context.root);
  const manifest = isRecord(context.manifest) ? context.manifest : {};
  const declared = declaredBy(manifest);
  const entries = entriesOf(root, manifest.exports);
  const faults = await Promise.all(
    entries.map(async ({ subpath, scripts, types }) =>
      faultsOf(declared, subpath, await reachedFrom(root, scripts), await reachedFrom(root, types)),
    ),
  );
  return [...faults.flat(), ...(await broughtFaults(root, manifest, declared, entries))];
}
