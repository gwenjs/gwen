/** The game folders of `node-fallback.test.ts`: a game and the packages beside it. */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const bases: string[] = [];

export function clean(): void {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
}

export function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

export interface Shape {
  /** Files of the game, over the default ones. */
  readonly game?: Readonly<Record<string, string>>;
  /** The files of each linked package. Each one sees the others. */
  readonly kits: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** The kits installed in the game, else linked there. */
  readonly installed?: readonly string[];
}

const SCENE = `import { defineScene } from "@gwenjs/core/scene";
export const Main = defineScene("Main", () => {});
`;

export function project(shape: Shape): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-hook-")));
  bases.push(base);
  const root = join(base, "game");
  const names = Object.keys(shape.kits);
  const dependencies = Object.fromEntries(names.map((name) => [name, "*"]));
  const files: Readonly<Record<string, string>> = {
    "package.json": JSON.stringify({ name: "game", type: "module", dependencies }),
    "index.html": '<script type="module" src="/@gwenjs/gwen-entry"></script>',
    "src/scenes/main.ts": SCENE,
    ...shape.game,
  };
  for (const [name, text] of Object.entries(files)) write(join(root, name), text);
  mkdirSync(join(root, "node_modules"), { recursive: true });
  for (const [name, kit] of Object.entries(shape.kits)) {
    const folder = join(base, "pkg", name);
    const entry = "module.js" in kit ? "module.js" : "module.ts";
    const exports = { ".": "./index.ts", "./module": `./${entry}` };
    const manifest = JSON.stringify({ name, version: "1.0.0", type: "module", exports });
    const all = { "package.json": manifest, "index.ts": `export const ${name}Mark = "${name}";\n` };
    for (const [file, text] of Object.entries({ ...all, ...kit })) write(join(folder, file), text);
    mkdirSync(join(folder, "node_modules"), { recursive: true });
    for (const other of names.filter((each) => each !== name)) {
      symlinkSync(join(base, "pkg", other), join(folder, "node_modules", other));
    }
  }
  for (const name of names) {
    const from = join(base, "pkg", name);
    const to = join(root, "node_modules", name);
    if (shape.installed?.includes(name))
      cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    else symlinkSync(from, to);
  }
  return root;
}

export function lines(root: string): string[] {
  const log = join(root, "../kits.log");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
}
