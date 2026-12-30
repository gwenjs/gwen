/**
 * @file The `first-kit` fixture on disk, outside of the workspace: the kit built by its own script,
 * a game that lists it, and a stand-in for the renderer package of its optional slot.
 */
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FIXTURE = fileURLToPath(new URL("./fixtures/first-kit", import.meta.url));
export const MODULES = fileURLToPath(new URL("../node_modules", import.meta.url));

export function write(dir: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

const roots: string[] = [];

/** A new folder outside of the workspace, removed by `removeFolders`. */
export function folder(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-first-kit-")));
  roots.push(root);
  return root;
}

export function removeFolders(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

/** Link each `@gwenjs/<name>` of this package into the `node_modules` of `dir`. */
function link(dir: string, names: readonly string[]): void {
  mkdirSync(path.join(dir, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of names) {
    const target = realpathSync(path.join(MODULES, "@gwenjs", name));
    symlinkSync(target, path.join(dir, "node_modules", "@gwenjs", name), "dir");
  }
}

/** The package of the optional slot: no renderer package lives in this repository. */
export function writeRenderer(dir: string): void {
  const manifest = {
    name: "@gwenjs/renderer-html",
    version: "1.0.0",
    type: "module",
    exports: {
      "./module": { types: "./module.d.ts", import: "./module.js" },
      "./visual": "./visual.js",
    },
    peerDependencies: { "@gwenjs/kit": "^1.0.0-alpha.0" },
  };
  write(dir, "package.json", JSON.stringify(manifest));
  write(
    dir,
    "module.js",
    `import { defineGwenModule } from "@gwenjs/kit/module";
export default defineGwenModule({
  meta: { name: "@gwenjs/renderer-html" },
  implements: { visual: "@gwenjs/renderer-html/visual" },
  setup() {},
});
`,
  );
  write(
    dir,
    "module.d.ts",
    `declare const renderer: import("@gwenjs/kit/module").GwenModuleFactory;
export default renderer;
`,
  );
  write(
    dir,
    "visual.js",
    `export const drawn = [];
export const useBox = (look) => (drawn.push(look), { set() {} });
export const useImage = useBox;
export const preloadImage = async () => {};
`,
  );
}

/** A copy of the kit of the fixture, built by its own `build` script. */
export function builtKit(): string {
  const dir = path.join(folder(), "coins-kit");
  cpSync(path.join(FIXTURE, "kit"), dir, {
    recursive: true,
    filter: (file) => !["node_modules", "dist"].includes(path.basename(file)),
  });
  link(dir, ["core", "kit", "physics2d", "schema"]);
  writeRenderer(path.join(dir, "node_modules", "@gwenjs", "renderer-html"));
  const env = { ...process.env, PATH: `${path.join(MODULES, ".bin")}:${process.env.PATH}` };
  execFileSync("pnpm", ["run", "build"], { cwd: dir, env, stdio: "pipe" });
  return dir;
}

/**
 * A copy of the game of the fixture that lists the built kit. With the renderer, the game and the kit
 * load one copy of it. Without, neither has it: a `load` of the slot would fail.
 */
export function linkedGame(kit: string, renderer: boolean): string {
  const dir = path.join(folder(), "game");
  cpSync(path.join(FIXTURE, "game"), dir, { recursive: true });
  link(dir, ["app", "core", "kit", "physics2d", "schema"]);
  symlinkSync(kit, path.join(dir, "node_modules", "coins-kit"), "dir");
  const slot = path.join("node_modules", "@gwenjs", "renderer-html");
  if (renderer) symlinkSync(path.join(kit, slot), path.join(dir, slot), "dir");
  else rmSync(path.join(kit, slot), { recursive: true, force: true });
  return dir;
}

export function hasFixture(file: string): boolean {
  return existsSync(path.join(FIXTURE, file));
}
