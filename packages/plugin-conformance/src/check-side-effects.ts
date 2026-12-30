import { realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { keptDefines } from "./check-kit-defines.js";
import { withProbe } from "./check-probe.js";
import type { Probe } from "./check-probe.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { resolveInstalledPackage } from "./installed-package.js";
import { indexJson, isRecord } from "./json.js";
import type { PackageContext } from "./package-context.js";
import type { ConformanceFinding } from "./types.js";

const CODE_FILE = /\.[cm]?js$/;

/** The `exports` conditions of the bundle: the same for every caller, never `development`. */
const BUILD_CONDITIONS = ["module", "browser", "production"];

/** The conditions that lead to an entry of the bundle: a bundler always adds the last two. */
const REACHED_CONDITIONS: ReadonlySet<string> = new Set([...BUILD_CONDITIONS, "import", "default"]);

/** What the check uses of Vite. It is not a dependency: it comes with `vitest`. */
interface Bundler {
  readonly build: (config: Record<string, unknown>) => Promise<unknown>;
}

function isBundler(value: unknown): value is Bundler {
  return isRecord(value) && typeof value.build === "function";
}

/** The Vite of the `vitest` the package installs, else of the `vitest` this check installs. */
async function loadBundler(root: string): Promise<Bundler | undefined> {
  for (const from of [root, path.dirname(fileURLToPath(import.meta.url))]) {
    const vitest = await resolveInstalledPackage(from, "vitest");
    if (vitest.kind !== "found") continue;
    const vite = await resolveInstalledPackage(await realpath(vitest.directory), "vite");
    if (vite.kind !== "found") continue;
    const entry = pathToFileURL(path.join(vite.directory, "dist/node/index.js")).href;
    const loaded: unknown = await import(/* @vite-ignore */ entry);
    if (isBundler(loaded)) return loaded;
  }
  return undefined;
}

/** True when the conditions of the bundle lead to a script file. */
function isCodeTarget(target: unknown): boolean {
  if (typeof target === "string") return CODE_FILE.test(target);
  if (Array.isArray(target)) return target.some(isCodeTarget);
  if (!isRecord(target)) return false;
  return Object.entries(target).some(
    ([name, value]) => REACHED_CONDITIONS.has(name) && isCodeTarget(value),
  );
}

/** The subpaths of `exports` that give code. A pattern (`*`) names no entry to import. */
function codeSubpaths(exportsValue: unknown): string[] {
  if (!isRecord(exportsValue)) return [];
  const sugar = !Object.keys(exportsValue).some((key) => key.startsWith("."));
  const table = sugar ? { ".": exportsValue } : exportsValue;
  return Object.entries(table)
    .filter(([subpath, target]) => !subpath.includes("*") && isCodeTarget(target))
    .map(([subpath]) => subpath);
}

/** A `sideEffects` entry as the bundlers read it: without a `/`, it matches at any depth. */
function anyDepth(glob: string): string {
  const bare = glob.replace(/^\.\//, "");
  return bare.includes("/") ? bare : `**/${bare}`;
}

/** The globs of the files that may stay, or `undefined` when `sideEffects` is not `false` or a list. */
function listedFiles(sideEffects: unknown): readonly string[] | undefined {
  if (sideEffects === false) return [];
  if (!Array.isArray(sideEffects)) return undefined;
  const globs = sideEffects.filter((glob) => typeof glob === "string");
  return globs.length === sideEffects.length ? globs.map(anyDepth) : undefined;
}

/** A subpath of `#gwen/` and any other package stay imports; the package itself is bundled. */
function isExternal(id: string, name: string): boolean {
  if (id.startsWith("#gwen/")) return true;
  if (id.startsWith(".") || id.startsWith("#") || id.startsWith("\0") || path.isAbsolute(id)) {
    return false;
  }
  return id !== name && !id.startsWith(`${name}/`);
}

/** The path inside the package of a bundled module, or `undefined` for a module outside it. */
function packageFile(id: string, root: string): string | undefined {
  if (!path.isAbsolute(id)) return undefined;
  const file = path.relative(root, id.replace(/\?.*$/, "")).split(path.sep).join("/");
  return file.startsWith("../") || file.startsWith("node_modules/") ? undefined : file;
}

/** The package files with code in the bundle of a build result. */
function bundledFiles(result: unknown, root: string): string[] {
  const builds: unknown[] = Array.isArray(result) ? result : [result];
  const outputs = builds.flatMap((built): unknown[] =>
    isRecord(built) && Array.isArray(built.output) ? built.output : [],
  );
  return outputs.flatMap((output) => {
    if (!isRecord(output) || !isRecord(output.modules)) return [];
    return Object.entries(output.modules).flatMap(([id, module]) => {
      if (!isRecord(module) || !module.renderedLength) return [];
      return packageFile(id, root) ?? [];
    });
  });
}

/** A Vite plugin that keeps the top-level effects of the package, whatever `sideEffects` says. */
function untrusted(root: string) {
  return {
    name: "gwen-conformance-untrusted",
    transform: (code: string, id: string) =>
      packageFile(id, root) === undefined
        ? undefined
        : { code, map: null, moduleSideEffects: true },
  };
}

/** Bundle a file that only imports `specifier`. */
async function bundle(
  bundler: Bundler,
  probe: Probe,
  specifier: string,
  position: number,
  plugins: readonly unknown[] = [],
): Promise<unknown> {
  const input = path.join(probe.dir, `entry-${position}.js`);
  await writeFile(input, `import ${JSON.stringify(specifier)};\n`);
  return bundler.build({
    root: probe.dir,
    plugins,
    configFile: false,
    logLevel: "silent",
    publicDir: false,
    resolve: { dedupe: [probe.name], conditions: BUILD_CONDITIONS },
    build: {
      write: false,
      minify: false,
      modulePreload: false,
      rollupOptions: {
        input,
        external: (id: string, _importer: unknown, resolved: boolean) =>
          !resolved && isExternal(id, probe.name),
      },
    },
  });
}

/** The line of an error that says why, without the path of the package. */
export function reason(error: unknown, root: string): string {
  const text = stripVTControlCharacters(error instanceof Error ? error.message : String(error));
  const lines = text.split("\n").flatMap((each) => each.trim() || []);
  const first = lines.find((each) => !each.startsWith("Build failed")) ?? text;
  const causedBy = lines.indexOf("Caused by:");
  const cause = causedBy < 0 ? undefined : lines[causedBy + 1];
  const line = cause === undefined ? first : `${first}: ${cause}`;
  const relative = path.relative(process.cwd(), root);
  const local = line.replaceAll(`${root}${path.sep}`, "");
  return relative === "" ? local : local.replaceAll(`${relative}${path.sep}`, "");
}

/**
 * `sideEffects` of `package.json` is `false` or a list of files, and a real bundle proves it: a
 * file that only imports a code entry of `exports` keeps no code of the package but the listed
 * files. Profile `kit` does not trust the field for a `define*` of the engine: none may stay.
 */
export async function checkSideEffects(
  context: PackageContext,
): Promise<readonly ConformanceFinding[]> {
  const manifest = isRecord(context.manifest) ? context.manifest : {};
  const subpaths = codeSubpaths(manifest.exports);
  const index = indexJson(context.text);
  const finding = (subpath: string, message: string, hint: string): ConformanceFinding => ({
    code: ConformanceErrorCodes.SIDE_EFFECTS,
    message,
    hint,
    file: "package.json",
    line: index.keyLine(["exports", subpath]) ?? 1,
  });
  const listed = listedFiles(manifest.sideEffects);
  return withProbe(context, async (probe) => {
    const specifierOf = (subpath: string): string => `${probe.name}${subpath.slice(1)}`;
    if (listed === undefined) {
      return subpaths.map((subpath) =>
        finding(
          subpath,
          `"${specifierOf(subpath)}" may have side effects: "sideEffects" is not false or a list of files`,
          'Set "sideEffects" in package.json to false, or to the files that must run on import.',
        ),
      );
    }
    const unbundlable = (subpath: string, why: string): ConformanceFinding =>
      finding(
        subpath,
        `"${specifierOf(subpath)}" cannot be bundled: ${why}`,
        "Make a bundler build a file that imports this entry.",
      );
    const found = await Promise.all(
      subpaths.map(async (subpath, position) => {
        const specifier = specifierOf(subpath);
        try {
          const bundler = await loadBundler(probe.root);
          if (bundler === undefined) {
            return [unbundlable(subpath, "Vite is not installed with vitest")];
          }
          const trusted = await bundle(bundler, probe, specifier, position);
          const unlisted = bundledFiles(trusted, probe.root).filter(
            (file) => !listed.some((glob) => path.posix.matchesGlob(file, glob)),
          );
          const keeps = `a bundle that only imports "${specifier}" keeps`;
          const left =
            unlisted.length === 0
              ? []
              : [
                  finding(
                    subpath,
                    `${keeps} code of ${unlisted.sort().join(", ")}`,
                    'Remove the top-level effect of the file, or list the file in "sideEffects".',
                  ),
                ];
          // `./module` runs in the build, never in a game.
          if (context.profile !== "kit" || subpath === "./module") return left;
          const plugins = [untrusted(probe.root)];
          const whole = await bundle(bundler, probe, specifier, position, plugins);
          const ready = keptDefines(whole, (id) => packageFile(id, probe.root)).map((each) =>
            finding(
              subpath,
              `${keeps} ${each.call} of ${each.file}`,
              "Write /* @__PURE__ */ before the call, so a bundler drops it from a game that does not use it.",
            ),
          );
          return [...left, ...ready];
        } catch (error) {
          return [unbundlable(subpath, reason(error, probe.root))];
        }
      }),
    );
    return found.flat();
  });
}
