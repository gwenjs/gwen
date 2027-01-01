/**
 * Packages built by a real `vite build` in lib mode, outside of the workspace. `@gwenjs/*` stays
 * external, as in a published package.
 */
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gwenLibrary } from "@gwenjs/vite";
import { build } from "vite";
import { afterAll } from "vitest";
import { writeDeep } from "./fixture.js";

const folders: string[] = [];

afterAll(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

/** `{ types, import }` of the built entry `name`. */
export const entry = (name: string) => ({
  types: `./dist/${name}.d.ts`,
  import: `./dist/${name}.js`,
});

export interface Built {
  /** Each file of `src`, by its path from there. */
  readonly sources: Readonly<Record<string, string>>;
  /** The entries of the build besides `index` and `module`, which every kit has. */
  readonly entries?: readonly string[];
  /** `exports` of the package besides `.` and `./module`. */
  readonly exports?: Readonly<Record<string, unknown>>;
  readonly imports?: Readonly<Record<string, string>>;
  /** Built with `gwenLibrary()`. */
  readonly compiled?: boolean;
  /** One built file for each source file. */
  readonly preserveModules?: boolean;
  readonly minify?: boolean;
}

/** A folder with the manifest and the types of a kit, and no built script yet. */
async function kitFolder(built: Omit<Built, "sources">): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gwen-conformance-built-"));
  folders.push(root);
  const manifest = {
    name: "@publish-kit/built",
    version: "1.0.0",
    license: "MPL-2.0",
    type: "module",
    sideEffects: false,
    files: ["dist"],
    exports: { ...built.exports, ".": entry("index"), "./module": entry("module") },
    ...(built.imports === undefined ? {} : { imports: built.imports }),
    gwen: { type: "kit" },
  };
  await writeDeep(root, "package.json", JSON.stringify(manifest));
  await writeDeep(root, "LICENSE", "MPL-2.0\n");
  for (const name of ["index", "module", ...(built.entries ?? [])]) {
    await writeDeep(root, `dist/${name}.d.ts`, "export {};\n");
  }
  return root;
}

/** A package built from `built.sources`, as its author would publish it. */
export async function builtPackage(built: Built): Promise<string> {
  const root = await kitFolder(built);
  const sources = { "module.ts": "export default {};\n", ...built.sources };
  for (const [file, text] of Object.entries(sources)) await writeDeep(root, `src/${file}`, text);
  const names = ["index", "module", ...(built.entries ?? [])];
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    server: { host: "127.0.0.1" },
    plugins: built.compiled === true ? [gwenLibrary()] : [],
    build: {
      // The types files are there already.
      emptyOutDir: false,
      minify: built.minify === true,
      lib: {
        entry: Object.fromEntries(names.map((name) => [name, path.join(root, `src/${name}.ts`)])),
        formats: ["es"],
        fileName: (_format, name) => `${name}.js`,
      },
      rollupOptions: {
        external: /^(@gwenjs\/|#)/,
        output:
          built.preserveModules === true
            ? { preserveModules: true, preserveModulesRoot: path.join(root, "src") }
            : {},
      },
    },
  });
  return root;
}

/** A kit built by an older `gwenLibrary()`, frozen in `fixtures/frozen-kit`. */
export async function frozenKit(): Promise<string> {
  const root = await kitFolder({});
  const frozen = new URL("../fixtures/frozen-kit/index.js.txt", import.meta.url);
  await writeDeep(root, "dist/index.js", readFileSync(frozen, "utf8"));
  await writeDeep(root, "dist/module.js", "export default {};\n");
  return root;
}
