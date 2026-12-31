/**
 * @file Resolve an npm module to its `./module` entry.
 *
 * One rule for the Vite loader and for `GwenApp`'s default loader.
 * No fallback to `exports["."]`, `main`, or `index.js`.
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { GwenError } from "@gwenjs/schema";
import { AppErrorCodes } from "./error-codes";
import { isRecord } from "./kit-validators";
import { foldersUp, packageFolder, realFolder } from "./package-walk";

/**
 * Absolute path of the `./module` entry of the package `name`, under the real
 * directory of the package.
 *
 * The package is the one an import from `root` finds, from the real path of
 * `root`: the package of `root` itself when its nearest `package.json` has that
 * `name` and `exports`, else the first `node_modules/<name>` up with a
 * `package.json`. That first one decides: no copy above it is read. A
 * `node_modules/<name>` folder with no `package.json` is passed over, as
 * `require` does, though an `import` may stop there.
 *
 * The real path matters when `node_modules/<name>` is a symlink (pnpm): a loader
 * that keeps symlinks would resolve the module's own deps from the game.
 *
 * `exports["./module"]` may be a string, or an object whose `import`
 * condition wins over `default`. A package found nowhere throws the filesystem
 * error of `<root>/node_modules/<name>/package.json`, and a `package.json` that
 * is not JSON a `SyntaxError`. Anything else throws `APP:MODULE_ENTRY_MISSING`.
 *
 * @param root - Folder of the project.
 * @param name - Npm package name, scoped or not.
 */
export function resolveModuleEntry(root: string, name: string): string {
  const parts = name.startsWith("@") ? name.split("/").slice(0, 2) : [name];
  const wanted = parts.join("/");
  const from = realFolder(root);
  // Found nowhere: the read below throws, on the path under `root` as given.
  const pkgDir =
    selfFolder(from, wanted) ??
    packageFolder(from, wanted) ??
    path.join(root, "node_modules", wanted);
  const pkgJson: unknown = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf-8"));
  const exp =
    typeof pkgJson === "object" && pkgJson !== null && "exports" in pkgJson
      ? pkgJson.exports
      : undefined;
  const entry = moduleExport(exp);
  if (entry === undefined) {
    throw new GwenError(
      AppErrorCodes.MODULE_ENTRY_MISSING,
      `${name} declares no ./module export.`,
      {
        composable: "setupModules",
        hint: __GWEN_DEV__
          ? "A GWEN module package must export ./module (defineGwenModule). Update the package or remove it from modules."
          : undefined,
      },
    );
  }
  return path.join(realpathSync(pkgDir), entry);
}

/**
 * Node's self-reference: the folder of the nearest `package.json` from `from` up, when it is the
 * package `name` and has `exports`. A `node_modules` folder ends the search.
 */
function selfFolder(from: string, name: string): string | undefined {
  for (const folder of foldersUp(from)) {
    if (path.basename(folder) === "node_modules") return undefined;
    const file = path.join(folder, "package.json");
    if (!existsSync(file)) continue;
    const manifest: unknown = JSON.parse(readFileSync(file, "utf-8"));
    if (!isRecord(manifest) || manifest["name"] !== name) return undefined;
    const exports = manifest["exports"];
    return exports === undefined || exports === null ? undefined : folder;
  }
  return undefined;
}

/** String path of `exports["./module"]`, or `undefined` when it is absent. */
function moduleExport(exp: unknown): string | undefined {
  const sub =
    typeof exp === "object" && exp !== null && "./module" in exp ? exp["./module"] : undefined;
  if (typeof sub === "string") return sub;
  if (typeof sub !== "object" || sub === null) return undefined;
  const imported = "import" in sub ? sub.import : undefined;
  const picked = imported ?? ("default" in sub ? sub.default : undefined);
  return typeof picked === "string" ? picked : undefined;
}
