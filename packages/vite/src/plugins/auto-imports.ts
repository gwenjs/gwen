import { writeFileSync, mkdirSync, existsSync, realpathSync } from "node:fs";
import { dirname, basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Plugin } from "vite";
import { createUnimport, type Unimport } from "unimport";
import type { AutoImport } from "@gwenjs/kit";
import type { GwenViteOptions } from "../types.js";

const AUTO_IMPORTS_VIRTUAL = "virtual:gwen/auto-imports";
const RESOLVED_AUTO_IMPORTS = "\0" + AUTO_IMPORTS_VIRTUAL;

/** The path of a Vite module id: no query, no hash. */
function filePathOf(id: string): string {
  const marks = [id.indexOf("?"), id.indexOf("#")].filter((at) => at >= 0);
  return marks.length === 0 ? id : id.slice(0, Math.min(...marks));
}

/**
 * True when `file` is part of the project: under the real path of `root`, and not in the built
 * `dist` of a package. A package linked from a workspace resolves outside `root`. A `dist` folder
 * directly under a directory with its own `package.json` (other than the root) is that package's
 * build output. A `dist` under the root itself, or under a folder with no `package.json` (as
 * `src/dist`), is the project's own source.
 */
function isProjectSource(root: string, file: string): boolean {
  const rel = relative(root, file);
  if (rel === "" || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) return false;
  for (let dir = dirname(file); dir !== root && dir !== dirname(dir); dir = dirname(dir)) {
    if (basename(dir) !== "dist") continue;
    const owner = dirname(dir);
    if (owner !== root && existsSync(join(owner, "package.json"))) return false;
  }
  return true;
}

/** `realpath(root)`, so a root reached through a symlink matches the real ids Vite serves. */
function realRoot(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    return resolve(root);
  }
}

/**
 * Provides auto-imports for all composables registered by GWEN modules.
 *
 * Two mechanisms:
 * 1. **Transform injection** — scans user files and injects `import { … } from '…'`
 *    for any registered composable used without an explicit import.
 * 2. **Virtual module** — `virtual:gwen/auto-imports` / `#gwen` re-exports everything
 *    for explicit barrel-style imports.
 * 3. **DTS** — writes `.gwen/types/auto-imports.d.ts` so TypeScript sees the globals.
 */
export function gwenAutoImportsPlugin(options: GwenViteOptions): Plugin {
  const entries = options.autoImports ?? [];
  let root = process.cwd();
  let realProjectRoot = realRoot(root);
  let ui: Unimport | null = null;

  function getUnimport(): Unimport {
    if (!ui) {
      ui = createUnimport({
        imports: entries.map((e) => ({
          name: e.name,
          as: e.as ?? e.name,
          from: e.from,
        })),
      });
    }
    return ui;
  }

  return {
    name: "gwen:auto-imports",

    configResolved(config) {
      root = config.root;
      realProjectRoot = realRoot(root);
    },

    buildStart() {
      // Reset so getUnimport() picks up the fully-populated entries array.
      ui = null;
      if (options.dts !== false) {
        writeDts(root, options.gwenDir ?? ".gwen", entries);
      }
    },

    resolveId(id) {
      if (id === "#gwen" || id === AUTO_IMPORTS_VIRTUAL) return RESOLVED_AUTO_IMPORTS;
    },

    load(id) {
      if (id !== RESOLVED_AUTO_IMPORTS) return;
      return generateAutoImportsModule(entries);
    },

    async transform(code, id) {
      if (!id.match(/\.(ts|tsx|js|jsx)$/)) return;
      if (id.includes("/node_modules/")) return;
      if (id.startsWith("\0")) return;
      if (entries.length === 0) return;
      if (!isProjectSource(realProjectRoot, resolve(filePathOf(id)))) return;

      const result = await getUnimport().injectImports(code, id);
      if (!result.s?.hasChanged()) return;

      return {
        code: result.s.toString(),
        map: result.s.generateMap({ hires: true, source: id, includeContent: true }),
      };
    },
  };
}

/**
 * Generates the virtual module source that re-exports all auto-imports.
 */
export function generateAutoImportsModule(entries: AutoImport[]): string {
  if (entries.length === 0) return "// no auto-imports registered\n";

  const grouped = new Map<string, Array<{ name: string; as?: string }>>();
  for (const entry of entries) {
    const list = grouped.get(entry.from) ?? [];
    const item: { name: string; as?: string } = { name: entry.name };
    if (entry.as !== undefined) item.as = entry.as;
    list.push(item);
    grouped.set(entry.from, list);
  }

  const lines: string[] = [];
  for (const [from, names] of grouped) {
    const specifiers = names.map(({ name, as }) => (as ? `${name} as ${as}` : name)).join(", ");
    lines.push(`export { ${specifiers} } from '${from}'`);
  }

  return lines.join("\n") + "\n";
}

/**
 * Writes `.gwen/types/auto-imports.d.ts` with global type declarations.
 */
function writeDts(root: string, gwenDir: string, entries: AutoImport[]): void {
  if (entries.length === 0) return;

  const dir = resolve(root, gwenDir, "types");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  const lines = [
    "// Generated by @gwenjs/vite — do not edit",
    "// Auto-imports type declarations",
    "",
    "export {}",
    "",
    "declare global {",
  ];

  for (const { name, as, from } of entries) {
    const localName = as ?? name;
    lines.push(`  const ${localName}: typeof import('${from}')['${name}']`);
  }

  lines.push("}", "");

  writeFileSync(resolve(dir, "auto-imports.d.ts"), lines.join("\n"));
}
