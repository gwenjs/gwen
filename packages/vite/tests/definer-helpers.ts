/**
 * A temp game folder for the tests of `definers` through `gwen()` (#2068): the framework linked
 * under `node_modules`, then the files of the test.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import type { InlineConfig } from "vite";
import { build } from "./isolated-server.js";

const vitePackage = fileURLToPath(new URL("../", import.meta.url));
const tools = fileURLToPath(new URL("../node_modules/", import.meta.url));

/** Where the kit of `definer-kit.ts` sits when the game installed it, as from a registry. */
export const INSTALLED = "node_modules/acme-kit";
/** Where it sits when the game writes it: a folder of the game, linked under `node_modules`. */
export const LINKED = "kits/acme-kit";

const roots: string[] = [];

/** Removes every game of the test. */
export function removeGames(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

export function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

export function lines(...parts: readonly string[]): string {
  return `${parts.join("\n")}\n`;
}

/** A game folder with `files`. A kit written under `LINKED` is linked as `node_modules/acme-kit`. */
export function openGame(files: Readonly<Record<string, string>>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-definer-game-")));
  roots.push(root);
  const modules = join(root, "node_modules");
  mkdirSync(join(modules, "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "schema"]) {
    symlinkSync(join(tools, "@gwenjs", name), join(modules, "@gwenjs", name), "dir");
  }
  symlinkSync(vitePackage, join(modules, "@gwenjs", "vite"), "dir");
  symlinkSync(join(tools, "vite"), join(modules, "vite"), "dir");
  write(root, "package.json", '{ "private": true, "type": "module" }\n');
  write(root, "gwen.config.ts", "export default {};\n");
  for (const [file, text] of Object.entries(files)) write(root, file, text);
  if (Object.keys(files).some((file) => file.startsWith(`${LINKED}/`))) {
    symlinkSync(join(root, LINKED), join(modules, "acme-kit"), "dir");
  }
  return root;
}

/** A `gwen.config.ts` that lists one module for each entry of `declared`, with its definers. */
export function configOf(declared: Readonly<Record<string, readonly object[]>>): string {
  const modules = Object.entries(declared).map(
    ([name, definers]) =>
      `defineGwenModule({ meta: { name: ${JSON.stringify(name)} }, definers: ${JSON.stringify(definers)}, setup() {} })`,
  );
  return lines(
    'import { defineGwenModule } from "@gwenjs/kit/module";',
    `export default { modules: [${modules.join(", ")}] };`,
  );
}

/** The error code of a thrown value, or of the first error of a build that holds it. */
function codeOf(error: Error): unknown {
  const first: unknown = "errors" in error && Array.isArray(error.errors) ? error.errors[0] : error;
  if (typeof first !== "object" || first === null) return undefined;
  if ("pluginCode" in first) return first.pluginCode;
  return "code" in first ? first.code : undefined;
}

/** A production build with `config`. `message` is "" when it passes. */
export async function built(config: InlineConfig) {
  const previous = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = "production";
  try {
    await build({ configFile: false, mode: "production", logLevel: "silent", ...config });
    return { code: undefined, message: "" };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { code: codeOf(error), message: stripVTControlCharacters(error.message) };
  } finally {
    if (previous === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = previous;
  }
}
