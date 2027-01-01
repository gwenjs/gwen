/**
 * The game folders of `restart-line.test.ts`, their linked packages beside them, and the run of
 * their steps in a plain Node process: under Vitest an `import()` is Vite's, which reads every file.
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REGISTER = new URL("../one-loader/register.mjs", import.meta.url).href;
const CHILD = fileURLToPath(new URL("child.mjs", import.meta.url));

export type Restart = "fresh" | "config-file";
export const RESTARTS: readonly Restart[] = ["fresh", "config-file"];

export type Step =
  | { readonly open: string; readonly restart: Restart }
  | { readonly restart: true }
  | { readonly close: true }
  | { readonly build: string }
  | { readonly save: readonly string[] }
  | { readonly write: Readonly<Record<string, string>> }
  | { readonly remove: readonly string[] };

/** One load of a dev server or a build: its lines, each with the logger that got it. */
export interface Seen {
  readonly said: readonly { readonly logger: number; readonly text: string }[];
  /** True when Vite kept the server that ran. */
  readonly refused: boolean;
}

export interface Kit {
  /** The entry is `module.js`, else `module.ts`. */
  readonly js?: boolean;
  /** What Node cannot read: no extension, or an enum. */
  readonly hard?: "noext" | "enum";
  /** The kits it brings. */
  readonly brings?: readonly string[];
  /** The kits its `modules` asks for itself. */
  readonly needs?: readonly string[];
  /** Lines before the module. */
  readonly head?: string;
  /** The `modules` of the module, in the place of what `brings` gives. */
  readonly modules?: string;
  /** The body of `setup()`, whose kit is `gwen`. */
  readonly setup?: string;
  /** Other files of the package. */
  readonly files?: Readonly<Record<string, string>>;
}

const HARD = {
  noext: 'import { L } from "./lab";\nvoid L;\n',
  enum: "enum L { x = 1 }\nvoid L.x;\n",
};

export function kitSource(name: string, kit: Kit = {}): string {
  const brings = kit.brings ?? [];
  const calls = brings.map((each) => `${each}: ${each}()`).join(", ");
  const modules = kit.modules ?? (brings.length === 0 ? "" : `modules: () => ({ ${calls} }),`);
  return `import { defineGwenModule } from "@gwenjs/kit/module";
${kit.hard === undefined ? "" : HARD[kit.hard]}${brings.map((each) => `import ${each} from "${each}/module";\n`).join("")}${kit.head ?? ""}
export default defineGwenModule({
  meta: { name: "${name}" },
  ${modules}
  async setup(_options, gwen) { ${kit.setup ?? ""} },
});
`;
}

export interface Config {
  readonly listed?: readonly string[];
  /** An enum: a new `gwen()` reads it again only then. */
  readonly hard?: boolean;
  /** Lines before the config. */
  readonly head?: string;
}

export function configSource({ listed = [], hard = false, head = "" }: Config): string {
  return `import { defineConfig } from "@gwenjs/app";
${listed.map((name) => `import ${name} from "${name}/module";\n`).join("")}${head}
${hard ? "enum Q { x = 1 }\nvoid Q.x;" : ""}
export default defineConfig({ modules: [${listed.map((name) => `${name}()`).join(", ")}] });
`;
}

export interface Game {
  readonly root: string;
  readonly config: string;
  /** The `./module` entry of the package `name`. */
  readonly entry: (name: string) => string;
  /** A file of the package `name`. */
  readonly of: (name: string, file: string) => string;
  /** A file of the game. */
  readonly at: (file: string) => string;
}

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const bases: string[] = [];

export function removeGames(): void {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
}

/** A game folder that lists `config.listed`. Each kit of `kits` is a package linked into it. */
export function game(
  kits: Readonly<Record<string, Kit>>,
  config: Config,
  files: Readonly<Record<string, string>> = {},
): Game {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-restart-line-")));
  bases.push(base);
  const root = join(base, "game");
  const of = (name: string, file: string): string => join(base, "pkg", name, file);
  const entry = (name: string): string => of(name, kits[name]?.js ? "module.js" : "module.ts");
  // A kit that another brings as optional must be a dependency of the game.
  const dependencies = Object.fromEntries(Object.keys(kits).map((name) => [name, "1.0.0"]));
  write(join(root, "package.json"), JSON.stringify({ name: "game", type: "module", dependencies }));
  write(join(root, "index.html"), '<script type="module" src="/@gwenjs/gwen-entry"></script>');
  write(
    join(root, "src/scenes/main.ts"),
    'import { defineScene } from "@gwenjs/core/scene";\nexport const Main = defineScene("Main", () => {});\n',
  );
  write(join(root, "gwen.config.ts"), configSource(config));
  for (const [file, text] of Object.entries(files)) write(join(root, file), text);
  mkdirSync(join(root, "node_modules"), { recursive: true });
  for (const [name, kit] of Object.entries(kits)) {
    const exports = { "./module": kit.js ? "./module.js" : "./module.ts" };
    write(
      of(name, "package.json"),
      JSON.stringify({ name, version: "1.0.0", type: "module", exports }),
    );
    write(of(name, "lab.ts"), "export const L = 1;\n");
    write(entry(name), kitSource(name, kit));
    for (const [file, text] of Object.entries(kit.files ?? {})) write(of(name, file), text);
    for (const brought of [...(kit.brings ?? []), ...(kit.needs ?? [])]) {
      mkdirSync(of(name, "node_modules"), { recursive: true });
      symlinkSync(join(base, "pkg", brought), of(name, join("node_modules", brought)));
    }
  }
  for (const name of Object.keys(kits)) {
    symlinkSync(join(base, "pkg", name), join(root, "node_modules", name));
  }
  return { root, config: join(root, "gwen.config.ts"), entry, of, at: (file) => join(root, file) };
}

/** What each load of `steps` said. `old` plays the Node that a `load` hook breaks. */
export async function run(steps: readonly Step[], old = false): Promise<readonly Seen[]> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("VITEST") && key !== "NODE_ENV" && key !== "NODE_OPTIONS",
    ),
  );
  const child = spawn(
    process.execPath,
    ["--import", REGISTER, CHILD, JSON.stringify({ steps, old })],
    { env: { ...env, GWEN_DEV: String(__GWEN_DEV__) } },
  );
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer) => (out += String(chunk)));
  child.stderr.on("data", (chunk: Buffer) => (err += String(chunk)));
  await new Promise((done) => child.on("close", done));
  const last = out.trim().split("\n").at(-1) ?? "";
  if (!last.startsWith("{")) throw new Error(`The child said nothing.\n${out}\n${err}`);
  const result: { readonly seen: readonly Seen[]; readonly error?: string } = JSON.parse(last);
  if (result.error !== undefined) throw new Error(`${result.error}\n${err}`);
  return result.seen;
}
