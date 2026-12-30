/**
 * `VITE:MODULE_NOT_LISTED` for a package whose optional slot is turned off (#2062): a real
 * `vite build` and a real dev server on a temp game, the message read as its author sees it.
 */

import {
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
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ViteErrorCodes } from "../src/errors.generated.js";
import { gwen } from "../src/index.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";

const tools = fileURLToPath(new URL("../node_modules/", import.meta.url));
const CAMERA = "@gwenjs/camera2d";
const CODE: string = ViteErrorCodes.MODULE_NOT_LISTED;
/** The lines that list the camera, which the message gave before `offBy`. */
const LINES = `import camera2d from "${CAMERA}/module" and modules: [camera2d()].`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** An installed module package, with a value to import. */
function install(root: string, name: string): void {
  const dir = join(root, "node_modules", name);
  const exports = { ".": "./index.js", "./module": "./module.js" };
  write(dir, "package.json", JSON.stringify({ name, version: "1.0.0", type: "module", exports }));
  write(dir, "index.js", "export const run = () => 1;\n");
  write(
    dir,
    "module.js",
    `import { defineGwenModule } from "@gwenjs/kit/module";\nexport default defineGwenModule({ meta: { name: "${name}" }, setup() {} });\n`,
  );
}

/** The kit `platformer` with its optional camera, and `world`, which may turn it off. */
const KITS = [
  'import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";',
  `const camera = optionalModule(async () => (await import("${CAMERA}/module")).default(), { package: "${CAMERA}" });`,
  'const platformer = defineGwenModule({ meta: { name: "platformer" }, modules: () => ({ camera }), setup() {} });',
].join("\n");

const WORLD =
  'const world = defineGwenModule({ meta: { name: "world" }, modules: () => ({ platformer: platformer() }), setup() {} });';
const MUTING =
  'const world = defineGwenModule({ meta: { name: "world" }, modules: () => ({ platformer: platformer({ modules: { camera: false } }) }), setup() {} });';

/** A game whose `gwen.config.ts` is the two kits, `more`, and `modules`. */
function game(modules: string, more: readonly string[] = [WORLD], dependencies = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-slot-off-")));
  roots.push(root);
  write(root, "package.json", JSON.stringify({ private: true, type: "module", dependencies }));
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit"]) {
    symlinkSync(join(tools, "@gwenjs", name), join(root, "node_modules", "@gwenjs", name), "dir");
  }
  install(root, CAMERA);
  write(
    root,
    "gwen.config.ts",
    `${KITS}\n${more.join("\n")}\nexport default { modules: [${modules}] };\n`,
  );
  write(root, "src/main.ts", `import { run } from "${CAMERA}";\nconsole.log(run());\n`);
  return root;
}

const DIRECT = "platformer({ modules: { camera: false } })";
const THROUGH = "platformer(), world({ modules: { platformer: { modules: { camera: false } } } })";
const SENTENCE =
  "platformer() brings it, and camera: false turns it off: remove camera: false, or list the module.";

/** The message of the refusal of a production build, with the `NODE_ENV` of `vite build`. */
async function built(root: string): Promise<string> {
  const previous = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = "production";
  try {
    await build({
      configFile: false,
      root,
      mode: "production",
      logLevel: "silent",
      plugins: gwen(),
      build: { write: false, rollupOptions: { input: join(root, "src/main.ts") } },
    });
    return "";
  } catch (error) {
    return String(error);
  } finally {
    if (previous === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = previous;
  }
}

/** The code and the message of a refusal of the dev server, which may throw no `Error`. */
function refusal(error: unknown): string {
  if (typeof error !== "object" || error === null) return String(error);
  const code = "code" in error ? String(error.code) : "";
  return `${code} ${"message" in error ? String(error.message) : ""}`;
}

/** The message of the refusal of each of `files`, on one dev server. */
async function served(root: string, files: readonly string[]): Promise<string[]> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [...gwen(), withoutPrebundle()],
  });
  try {
    const messages: string[] = [];
    for (const file of files) {
      messages.push(
        await server.environments.client.transformRequest(`/${file}`).then(() => "", refusal),
      );
    }
    return messages;
  } finally {
    await server.close();
  }
}

describe("a refused import says who turned its optional slot off", { timeout: 120_000 }, () => {
  it("a build names the write", async () => {
    const message = await built(game(DIRECT));

    expect(message).toContain(CODE);
    expect(message).toContain(LINES);
    expect(message).toContain(SENTENCE);
    expect(message).not.toContain("Fix:");
  });

  it("dev names the write", async () => {
    const [message = ""] = await served(game(DIRECT), ["src/main.ts"]);

    expect(message).toContain(LINES);
    expect(message).toContain(SENTENCE);
  });

  it("a write through a kit is named", async () => {
    const message = await built(game(THROUGH));

    expect(message).toContain(LINES);
    expect(message).toContain("platformer: { modules: { camera: false } } turns it off");
    expect(message).toContain("remove camera: false");
  });

  it("a module above is named", async () => {
    const message = await built(game("world()", [MUTING]));

    expect(message).toContain(LINES);
    expect(message).toContain('the module "world" turns it off');
    expect(message).not.toContain("remove camera: false");
  });

  it("only an off slot adds it", async () => {
    const hud =
      'const hud = defineGwenModule({ meta: { name: "hud" }, modules: () => ({ input: optionalModule(async () => (await import("@me/other/module")).default(), { package: "@me/input" }) }), setup() {} });';
    const root = game(`${DIRECT}, hud()`, [hud], { "@me/input": "^1.0.0" });
    for (const name of ["@me/input", "@me/other", "@me/plain"]) install(root, name);
    write(root, "src/input.ts", 'import { run } from "@me/input";\nconsole.log(run());\n');
    write(root, "src/plain.ts", 'import { run } from "@me/plain";\nconsole.log(run());\n');

    const [off, ...others] = await served(root, ["src/main.ts", "src/input.ts", "src/plain.ts"]);

    expect(others.map((each) => each.includes(CODE))).toStrictEqual([true, true]);
    expect(others.filter((each) => each.includes("turns it off"))).toStrictEqual([]);
    expect(off).toContain("turns it off");
  });

  it("the errors pages name it", () => {
    const section = (page: string): string => {
      const text = readFileSync(new URL(`../../../${page}`, import.meta.url), "utf8");
      return text.split("{#vite-module-not-listed}")[1]?.split("\n### ")[0] ?? "";
    };

    expect(section("docs/api/errors.md")).toContain("turns it off");
    expect(section("docs/fr/api/errors.md")).toContain("désactive");
  });
});
