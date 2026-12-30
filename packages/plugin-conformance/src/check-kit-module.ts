/** What the built `./module` of a kit brings: its static imports, and the slots it gives. */
import { realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { reason } from "./check-side-effects.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { packageOf } from "./imported-packages.js";
import { isRecord } from "./json.js";
import type { ConformanceFinding } from "./types.js";

/** A module that brings others: an object, or the function `defineGwenModule` returns. */
interface Bringer {
  readonly defaults?: unknown;
  modules(options: object): unknown;
}

function isBringer(value: unknown): value is Bringer {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return false;
  return "modules" in value && typeof value.modules === "function";
}

/** The `package` of each optional slot, with the default options. `load` is never called. */
async function slotPackages(loaded: unknown): Promise<readonly string[]> {
  const definition = isRecord(loaded) ? loaded.default : undefined;
  if (!isBringer(definition)) return [];
  const given = await definition.modules(Object.assign({}, definition.defaults));
  if (!isRecord(given)) return [];
  return Object.values(given).flatMap((slot) =>
    isRecord(slot) && slot.kind === "gwen:optional-slot" && typeof slot.package === "string"
      ? [slot.package]
      : [],
  );
}

/**
 * One finding per package that `./module` brings and `unused` accepts, by an import or a slot, and
 * one when its slots cannot be read. `script` is the built file of `./module`, which is run.
 */
export async function checkKitModule(kit: {
  readonly root: string;
  readonly script: string | undefined;
  readonly imports: readonly {
    readonly specifier: string;
    readonly file: string;
    readonly line: number;
  }[];
  readonly unused: (name: string) => boolean;
}): Promise<readonly ConformanceFinding[]> {
  const found = new Map<string, ConformanceFinding>();
  const code = ConformanceErrorCodes.KIT_ENTRY;
  const bring = (specifier: string, file: string, line?: number): void => {
    const name = packageOf(specifier);
    if (name === undefined || found.has(name) || !kit.unused(name)) return;
    found.set(name, {
      code,
      message: `entry "./module" brings the required package ${name}, which no code of the kit imports in ${file}`,
      hint: `Make "${name}" an optional peer and bring it with optionalModule(), or import it from the code of the kit.`,
      file,
      ...(line === undefined ? {} : { line }),
    });
  };
  for (const site of kit.imports) bring(site.specifier, site.file, site.line);
  if (kit.script === undefined) return [...found.values()];

  const root = await realpath(kit.root);
  const file = path.relative(kit.root, kit.script).split(path.sep).join("/");
  let fault = 'entry "./module" cannot be loaded';
  let hint = "Build the package so that Node can import this file.";
  try {
    const href = pathToFileURL(path.join(root, file)).href;
    const loaded: unknown = await import(/* @vite-ignore */ href);
    fault = 'modules() of entry "./module" throws';
    hint = "Make modules() give its slots with the default options, without throwing.";
    for (const name of await slotPackages(loaded)) bring(name, file);
  } catch (cause) {
    const message = `${fault}, so its slots are not read: ${reason(cause, root)} in ${file}`;
    // Not a package name: it never meets one of a package.
    found.set("", { code, message, hint, file });
  }
  return [...found.values()];
}
