// The check `compiled`: the rule is the one of `@gwenjs/vite`, the tool that compiles a package.
import path from "node:path";
import { loadCompiler } from "./check-compiled-load.js";
import { reachedScripts } from "./check-kit-entries.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { isRecord } from "./json.js";
import type { PackageContext } from "./package-context.js";
import { readTextIfPresent } from "./source-files.js";
import type { ConformanceFinding } from "./types.js";

/** The words `notCompiled` parses a file for: a package without one never loads `@gwenjs/vite`. */
export const WORDS = [
  "defineActor",
  "definePrefab",
  "defineSystem",
  "defineLayout",
  "onEnter",
  "onExit",
  "onPreload",
  "withAsyncContext",
];

const PAGE = "https://gwenjs.github.io/gwen/kit/publish-a-kit";

interface Compiler {
  notCompiled(code: string): Promise<readonly string[] | undefined>;
}

function isCompiler(loaded: unknown): loaded is Compiler {
  return isRecord(loaded) && typeof loaded.notCompiled === "function";
}

function finding(message: string, hint: string, file: string): ConformanceFinding {
  return { code: ConformanceErrorCodes.NOT_COMPILED, message, hint, file };
}

function noCompiler(file: string, why: string): ConformanceFinding {
  return finding(
    `${file} cannot be checked: @gwenjs/vite/internal ${why}`,
    "Run `pnpm add -D @gwenjs/vite`, at the version of the other @gwenjs packages.",
    file,
  );
}

/** One finding for the package: the first built script, by path, that is not compiled. */
export async function checkCompiled(
  context: PackageContext,
): Promise<readonly ConformanceFinding[]> {
  const root = path.resolve(context.root);
  const manifest = isRecord(context.manifest) ? context.manifest : {};
  const needing: { readonly file: string; readonly code: string }[] = [];
  for (const full of await reachedScripts(root, manifest)) {
    const code = await readTextIfPresent(full);
    if (code === undefined || !WORDS.some((word) => code.includes(word))) continue;
    needing.push({ file: path.relative(root, full).split(path.sep).join("/"), code });
  }
  const [first] = needing;
  if (first === undefined) return [];
  let loaded: unknown;
  try {
    loaded = await loadCompiler();
  } catch (error) {
    return [noCompiler(first.file, `does not load (${String(error)})`)];
  }
  if (!isCompiler(loaded)) return [noCompiler(first.file, "has no notCompiled")];
  for (const { file, code } of needing) {
    const names = await loaded.notCompiled(code);
    if (names === undefined) continue;
    const held = names.length === 0 ? "" : `, in ${names.slice(0, 3).join(", ")}`;
    return [
      finding(
        `${file} is not compiled: gwenLibrary() would still write in it${held}`,
        `Build the package with gwenLibrary() of @gwenjs/vite, declare with const, and call each imported define* function itself, not a variable that holds it. See ${PAGE}`,
        file,
      ),
    ];
  }
  return [];
}
