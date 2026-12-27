/** A scene as default export of its file: what the scanner reads and what the scenes module serves. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateScenesModule } from "../src/entry-gen.js";
import { ViteErrorCodes } from "../src/errors.generated.js";
import { gwen } from "../src/index.js";
import { scanScenes } from "../src/scanners/index.js";
import { flatPlugins } from "./hmr-helpers.js";
import { closeOpenServers, FakeServer, fire, serve } from "./hmr-server-support.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";

const packages = fileURLToPath(new URL("../../", import.meta.url));
const TIMEOUT = 120_000;
const IMPORT = 'import { defineScene } from "@gwenjs/core/scene";\n';

let root: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-scene-default-")));
});

afterEach(async () => {
  await closeOpenServers();
  rmSync(root, { recursive: true, force: true });
});

function write(file: string, text: string): string {
  const full = join(root, file);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
  return full;
}

/** A scene file under `src/scenes/`, with the import of `defineScene`. */
function writeScene(file: string, body: string): string {
  return write(`src/scenes/${file}`, `${IMPORT}${body}\n`);
}

const call = (name: string): string => `defineScene("${name}", () => {})`;

/** The names the scenes module registers, in order. */
function registeredNames(module: Record<string, unknown>): string[] {
  const names: string[] = [];
  const registerScenes = module["registerScenes"];
  if (typeof registerScenes !== "function") throw new Error("no registerScenes");
  registerScenes({ register: (scene: { sceneName: string }) => names.push(scene.sceneName) });
  return names;
}

describe("default scene exports", { timeout: TIMEOUT }, () => {
  it("default exports with clashing names all register from the scenes module", async () => {
    mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
    for (const name of ["app", "core", "kit", "vite"]) {
      symlinkSync(join(packages, name), join(root, "node_modules", "@gwenjs", name), "dir");
    }
    write("package.json", `{ "name": "game", "type": "module" }`);
    write(
      "gwen.config.ts",
      `import { defineConfig } from "@gwenjs/app";\nexport default defineConfig({});\n`,
    );
    writeScene("a.ts", `const Level = ${call("a")};\nexport default Level;`);
    writeScene("b.ts", `const Level = ${call("b")};\nexport { Level as default };`);
    writeScene("c.ts", `export const level_1 = ${call("c")};`);
    for (const name of ["level-1", "level_1", "new", "scenes"]) {
      writeScene(`${name}.ts`, `export default ${call(name)};`);
    }
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, watch: null },
      plugins: [...gwen(), withoutPrebundle()],
    });
    try {
      const registered = await server
        .ssrLoadModule("/@gwenjs/gwen-scenes")
        .then(registeredNames, String);
      expect(registered).toEqual(["a", "b", "c", "level-1", "level_1", "new", "scenes"]);
    } finally {
      await server.close();
    }
  });

  it("the scene name of a default export is the one of the exported call", () => {
    const other = `const other = ${call("other")};\n`;
    writeScene("level.ts", `${other}export default ${call("level")};`);
    expect(scanScenes(root).map((scene) => scene.sceneName)).toEqual(["level"]);

    writeScene(
      "level.ts",
      `${other}const NAME = "level";\nexport default defineScene(NAME, () => {});`,
    );
    expect(() => scanScenes(root)).toThrow(
      expect.objectContaining({
        code: ViteErrorCodes.SCENE_NAME_UNRESOLVED,
        message: expect.stringContaining(
          'Scene file "src/scenes/level.ts" has no literal scene name.',
        ),
      }),
    );
  });

  it("a default scene beats a helper class but not a named scene", () => {
    const local = `const L = ${call("alias")};\nexport { L as Alias };\n`;
    writeScene("alias.ts", `${local}export default ${call("dropped-alias")};`);
    writeScene("boss.ts", `export class Boss { name = "boss" }\nexport default ${call("x")};`);
    writeScene("helper.ts", `export class Enemy {}\nexport default ${call("helper")};`);
    writeScene("keep.ts", `export const Kept = ${call("kept")};\nexport default ${call("y")};`);
    writeScene("level.ts", `export const Level = ${call("level")};`);
    const listed = `const L = ${call("listed")};\nexport { L };\n`;
    writeScene("list.ts", `${listed}export default class Helper {}`);
    const main = `export default class Main { name = "main" }`;
    writeScene("main.ts", `export const Side = ${call("side")};\n${main}`);
    writeScene("named.ts", `export class Named { name = "named" }`);
    const orc = `export default class Orc { name = "orc" }`;
    writeScene("orc.ts", `export class Goblin { name = "goblin" }\n${orc}`);
    writeScene("player.ts", `export default class Player { name = "player" }`);
    const helper = "__gwenScene_68656c706572";

    const scenes = scanScenes(root);

    expect(scenes.map((scene) => [scene.className, scene.sceneName])).toEqual([
      ["Alias", "alias"],
      ["Boss", "boss"],
      [helper, "helper"],
      ["Kept", "kept"],
      ["Level", "level"],
      ["L", "listed"],
      ["Side", "side"],
      ["Named", "named"],
      ["Goblin", "goblin"],
      ["Player", "player"],
    ]);
    expect(generateScenesModule(scenes, undefined)).toBe(
      [
        'import { Alias as __gwenScene_616c696173 } from "/src/scenes/alias.ts";',
        'import { Boss as __gwenScene_626f7373 } from "/src/scenes/boss.ts";',
        `import ${helper} from "/src/scenes/helper.ts";`,
        'import { Kept as __gwenScene_6b656570 } from "/src/scenes/keep.ts";',
        'import { Level as __gwenScene_6c6576656c } from "/src/scenes/level.ts";',
        'import { L as __gwenScene_6c697374 } from "/src/scenes/list.ts";',
        'import { Side as __gwenScene_6d61696e } from "/src/scenes/main.ts";',
        'import { Named as __gwenScene_6e616d6564 } from "/src/scenes/named.ts";',
        'import { Goblin as __gwenScene_6f7263 } from "/src/scenes/orc.ts";',
        'import __gwenScene_706c61796572 from "/src/scenes/player.ts";',
        "",
        "export function registerScenes(scenes) {",
        "  scenes.register(__gwenScene_616c696173);",
        "  scenes.register(new __gwenScene_626f7373(scenes));",
        `  scenes.register(${helper});`,
        "  scenes.register(__gwenScene_6b656570);",
        "  scenes.register(__gwenScene_6c6576656c);",
        "  scenes.register(__gwenScene_6c697374);",
        "  scenes.register(__gwenScene_6d61696e);",
        "  scenes.register(new __gwenScene_6e616d6564(scenes));",
        "  scenes.register(new __gwenScene_6f7263(scenes));",
        "  scenes.register(new __gwenScene_706c61796572(scenes));",
        "}",
        "",
        "export const mainScene = undefined;",
      ].join("\n"),
    );
  });

  it("a dev server serves the new import after a scene changes its export form", async () => {
    write("gwen.config.ts", "export default { modules: [] };\n");
    const named = `export const A = ${call("a")};`;
    const file = writeScene("a.ts", named);
    const plugins = flatPlugins(gwen());
    const server = new FakeServer(root);
    await serve(plugins, server);
    const served = async (): Promise<string> => {
      const client = server.live.environments.client;
      return (await client.transformRequest("/@gwenjs/gwen-scenes"))?.code ?? "";
    };
    // Vite adds `?t=` after an edit: the specifier is matched by its start.
    const namedImport = 'import { A as __gwenScene_61 } from "/src/scenes/a.ts';
    expect(await served()).toContain(namedImport);

    writeScene("a.ts", `export default ${call("a")};`);
    await fire(plugins, server, "change", file);
    expect(await served()).toContain('import __gwenScene_61 from "/src/scenes/a.ts');

    writeScene("a.ts", named);
    await fire(plugins, server, "change", file);
    expect(await served()).toContain(namedImport);
  });
});

/** What a real dev server registers from the scenes module: the names, or the load error. */
async function registeredByDevServer(): Promise<string[] | string> {
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "vite"]) {
    symlinkSync(join(packages, name), join(root, "node_modules", "@gwenjs", name), "dir");
  }
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "gwen.config.ts",
    `import { defineConfig } from "@gwenjs/app";\nexport default defineConfig({});\n`,
  );
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, watch: null },
    plugins: [...gwen(), withoutPrebundle()],
  });
  try {
    return await server.ssrLoadModule("/@gwenjs/gwen-scenes").then(registeredNames, String);
  } finally {
    await server.close();
  }
}

/** A class scene: the scanner reads `name`, `registeredNames` reads `sceneName`. */
const classBody = (name: string): string => `{ name = "${name}"; sceneName = "${name}" }`;

describe("scene export names", { timeout: TIMEOUT }, () => {
  it("scene files that share an export name all register from the scenes module", async () => {
    writeScene("a.ts", `export const Scene = ${call("a")};`);
    writeScene("b.ts", `export class Scene ${classBody("b")}`);
    writeScene("c.ts", `export const Scene = ${call("c")};`);
    writeScene("d.ts", `export class Scene ${classBody("d")}`);
    writeScene("e.ts", `const Level = ${call("e")};\nexport { Level as Scene };`);
    writeScene("f.ts", `export default class Scene ${classBody("f")}`);

    expect(await registeredByDevServer()).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("a scene exported under a name of the scenes module registers", async () => {
    writeScene("a.ts", `export const mainScene = ${call("a")};`);
    writeScene("b.ts", `export const registerScenes = ${call("b")};`);
    writeScene("c.ts", `export const scenes = ${call("c")};`);

    expect(await registeredByDevServer()).toEqual(["a", "b", "c"]);
  });
});
