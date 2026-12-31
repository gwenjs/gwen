/** A repository whose `package.json` is a package, with a game in a sub-folder of it (#2335). */
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPackage,
  createFolder,
  linkWorkspace,
  storeDependency,
  type Game,
} from "./provider-dev-support";

const FIXTURES = fileURLToPath(new URL("../fixtures", import.meta.url));

export const SELF = "fixture-provider-dev-self";
/** What the package imports, and no game source. */
export const SELF_LIB = `${SELF}-lib`;
/** The dependency and a scene of the game share a module of it: a late run moves it, and reloads. */
const SHARED = `${SELF}-shared`;

export const SELF_MODULE = `import { defineConfig } from "@gwenjs/app";\nimport self from "${SELF}/module";\nexport default defineConfig({ mainScene: "main", modules: [self] });\n`;
export const SELF_ROW = `import { defineConfig } from "@gwenjs/app";\nexport default defineConfig({ mainScene: "main", plugins: [{ name: "self", src: "${SELF}", export: "SelfPlugin", options: { label: "from the row" } }] });\n`;

/** A plain dependency `name`, in `folder`: its entry, then its other `files`. */
function writeDependency(folder: string, name: string, files: Record<string, string>): void {
  mkdirSync(folder, { recursive: true });
  const exports = { ".": "./index.js", "./inner.js": "./inner.js" };
  const manifest = JSON.stringify({ name, type: "module", exports });
  for (const [file, source] of Object.entries({ "package.json": manifest, ...files })) {
    writeFileSync(join(folder, file), source);
  }
}

const SCENE = `import { defineScene } from "@gwenjs/core/scene";
import { value } from "${SHARED}";
export const shared = defineScene("shared", () => void value);
`;

export interface SelfGame extends Game {
  /** The folder of the package. `root` is the game, in it, with no `package.json`. */
  readonly repo: string;
}

/**
 * The game of `config`. The dependency of the package sits in the `node_modules` of the repository,
 * unless `stored`: then only the `dist` of the package links it, and the game cannot resolve it.
 */
export function createSelfGame(config: string, stored = false): SelfGame {
  const { root: repo, remove } = createFolder("provider-self-");
  try {
    cpSync(join(FIXTURES, "provider-dev-self"), repo, { recursive: true });
    buildPackage(repo);
    linkWorkspace(repo, ["app", "core", "kit", "renderer-core"]);
    const root = join(repo, "game");
    cpSync(join(FIXTURES, "provider-dev-app"), root, { recursive: true });
    writeFileSync(join(root, "gwen.config.ts"), config);
    const modules = join(repo, "node_modules");
    writeDependency(join(modules, SHARED), SHARED, {
      "index.js": 'export { value } from "./inner.js";\n',
      "inner.js": "export const value = 1;\n",
    });
    writeFileSync(join(root, "src", "scenes", "shared.ts"), SCENE);
    const source = `export { value } from "${SHARED}/inner.js";\n`;
    if (stored) {
      // From `node_modules`, `../dist` is the folder of the built files of the package.
      storeDependency(repo, SELF_LIB, ["../dist"]);
      writeFileSync(join(repo, "dist", "node_modules", SELF_LIB, "index.js"), source);
    } else writeDependency(join(modules, SELF_LIB), SELF_LIB, { "index.js": source });
    return { root, repo, remove };
  } catch (error) {
    remove();
    throw error;
  }
}
