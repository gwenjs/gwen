/** The game folder and the real saves of the suites that watch a dev server (#2309, #2318). */
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The `@gwenjs` packages this suite depends on. */
const LINKED = fileURLToPath(new URL("../node_modules/@gwenjs", import.meta.url));

/** The folders to remove after each test. */
export const roots: string[] = [];

export const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export function write(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

export const version = (name: string): string => `export const value = "${name}";\n`;

/** A game folder with the `@gwenjs` packages and `files`, each with the text of `v1`. */
export function game(files: readonly string[], config = "modules: []"): string {
  const root = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-early-"))), "game");
  roots.push(path.dirname(root));
  write(root, "package.json", JSON.stringify({ name: "early-game", type: "module" }));
  write(root, "gwen.config.ts", `export default { ${config} };\n`);
  for (const name of readdirSync(LINKED)) {
    const at = path.join(root, "node_modules", "@gwenjs", name);
    mkdirSync(path.dirname(at), { recursive: true });
    symlinkSync(realpathSync(path.join(LINKED, name)), at, "dir");
  }
  for (const file of files) write(root, file, version("v1"));
  return root;
}
