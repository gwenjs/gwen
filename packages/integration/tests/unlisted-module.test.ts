/**
 * @file `VITE:MODULE_NOT_LISTED` (#2054): a real `vite build`, a real dev server and a real
 * `vitest`, with the public `gwen()` and packages on the disk of a temp game. Needs `pnpm build:ts`.
 */
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gwen, gwenVitePlugin } from "@gwenjs/vite";
import {
  build,
  createServer,
  type HotPayload,
  type Plugin,
  type PluginOption,
  type ServerOptions,
  type ViteDevServer,
} from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startVitest } from "vitest/node";

/** The disk the watcher of vite reads: loaded before vite. */
const disk = await vi.hoisted(() => import("./first-scan-disk.js"));

/** The `@gwenjs` packages this suite depends on, and the runner it starts. */
const LINKED = fileURLToPath(new URL("../node_modules/@gwenjs", import.meta.url));
const VITEST = fileURLToPath(new URL("../node_modules/vitest", import.meta.url));
const CODE = "VITE:MODULE_NOT_LISTED";
const PHYSICS_CODE = "VITE:VARIANT_REQUIRED";
const THREE = "@gwenjs/renderer-three";
/** The plugin every package of `install` exports. */
const PLUGIN = "FixturePlugin";

const roots: string[] = [];
const servers: ViteDevServer[] = [];
const restores: Array<() => void> = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const restore of restores.splice(0).reverse()) restore();
  for (const server of servers.splice(0)) await server.close();
  disk.release();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

function link(target: string, at: string): void {
  mkdirSync(path.dirname(at), { recursive: true });
  symlinkSync(realpathSync(target), at, "dir");
}

/** A game folder with its own `node_modules`, one folder under a workspace a test may fill. */
function game(config = "modules: []", imports: readonly string[] = []): string {
  const workspace = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-unlisted-")));
  roots.push(workspace);
  const root = path.join(workspace, "game");
  write(root, "package.json", JSON.stringify({ name: "unlisted-game", type: "module" }));
  writeConfig(root, config, imports);
  for (const name of readdirSync(LINKED)) {
    link(path.join(LINKED, name), path.join(root, "node_modules", "@gwenjs", name));
  }
  return root;
}

function writeConfig(root: string, config: string, imports: readonly string[] = []): void {
  write(root, "gwen.config.ts", `${imports.join("\n")}\nexport default { ${config} };\n`);
}

/** `import <binding> from "<pkg>/module";` */
const listing = (binding: string, pkg: string): string => `import ${binding} from "${pkg}/module";`;

interface Package {
  /** `meta.name` of `./module`. */
  readonly moduleName?: string;
  /** Source of `./module`, in place of a module. */
  readonly moduleSource?: string;
  /** No `./module` export. */
  readonly plain?: boolean;
  /** More keys of `package.json`. */
  readonly manifest?: Record<string, unknown>;
}

function manifestOf(name: string, options: Package): string {
  const exports = {
    ".": "./index.js",
    "./helper": "./index.js",
    "./sub": "./index.js",
    ...(options.plain === true ? {} : { "./module": "./module.js" }),
  };
  return JSON.stringify({ name, type: "module", exports, ...options.manifest });
}

/** An installed package with the shape of `@gwenjs/renderer-three`: a value and a `./module`. */
function install(root: string, name: string, options: Package = {}): void {
  const dir = path.join(root, "node_modules", name);
  const meta = JSON.stringify({ name: options.moduleName ?? name });
  write(dir, "package.json", manifestOf(name, options));
  // As the real packages: a plugin under its name, and no default export.
  write(
    dir,
    "index.js",
    `export const run = () => "run:${name}";\nexport const ${PLUGIN} = () => ({ name: "${name}", setup() {} });\n`,
  );
  write(
    dir,
    "module.js",
    options.moduleSource ??
      `import { defineGwenModule } from "@gwenjs/kit/module";\nexport default defineGwenModule({ meta: ${meta}, setup() {} });\n`,
  );
}

const importing = (pkg: string): string => `import { run } from "${pkg}";\nconsole.log(run());\n`;

/** A plugin file of the game that wraps the plugin of `pkg`. */
const wrapping = (pkg: string): string =>
  `import { ${PLUGIN} } from "${pkg}";\nexport default ${PLUGIN};\n`;

/** A plugin file that imports no package. */
const OWN_PLUGIN = 'export default () => ({ name: "own", setup() {} });\n';

/** `"accepted"`, or `code` and message of the guard error. Any other failure is thrown. */
async function outcome(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return "accepted";
  } catch (error) {
    const refused = guardError(error);
    if (refused === undefined) throw error;
    return refused;
  }
}

function guardError(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && "message" in error) {
    if (error.code === CODE || error.code === PHYSICS_CODE) {
      return `${error.code}\n${String(error.message)}`;
    }
  }
  if ("errors" in error && Array.isArray(error.errors)) {
    for (const each of error.errors) {
      const found = guardError(each);
      if (found !== undefined) return found;
    }
  }
  return "cause" in error ? guardError(error.cause) : undefined;
}

/** A production build of one file of the game. */
function produce(root: string, file: string): Promise<unknown> {
  return build({
    root,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    plugins: gwen({ root }),
    build: { outDir: "dist", rollupOptions: { input: path.join(root, file) } },
  });
}

/** A production build of the game as its page loads it, plugins of the config included. */
function produceGame(root: string, file: string): Promise<unknown> {
  write(
    root,
    ".gwen/index.html",
    '<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>',
  );
  return build({
    root,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    plugins: gwen({ root }),
    build: {
      outDir: "dist",
      rollupOptions: {
        input: { index: path.join(root, ".gwen/index.html"), file: path.join(root, file) },
      },
    },
  });
}

/** Writes in the config the `nth` import and `modules` advice of `message`, as it is written. */
function follow(root: string, message: string, nth = 0): void {
  const advice =
    /(import \w+ from "[^"]+"(?:, import \w+ from "[^"]+")*) and (modules: \[[^\]]*\])/g;
  const [, imports = "", modules = ""] = [...message.matchAll(advice)][nth] ?? [];
  writeConfig(
    root,
    modules,
    imports.split(", ").map((line) => `${line};`),
  );
}

/** A real dev server on the game, with a file watcher when `watched`: `true` or its options. */
async function serve(
  root: string,
  watched: boolean | ServerOptions["watch"] = false,
  more: Plugin[] = [],
  base: PluginOption = gwen({ root }),
): Promise<ViteDevServer> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    cacheDir: path.join(root, ".vite"),
    optimizeDeps: { noDiscovery: true },
    server: {
      middlewareMode: true,
      hmr: false,
      ...(watched === true ? {} : { watch: watched || null }),
    },
    plugins: [
      base,
      ...more,
      {
        name: "test:no-prebundle",
        configResolved(config) {
          config.optimizeDeps.include = [];
          for (const environment of Object.values(config.environments)) {
            environment.optimizeDeps.include = [];
          }
        },
      },
    ],
  });
  servers.push(server);
  return server;
}

/** What a dev server answers for `file`, written with `source` first when given. */
function ask(server: ViteDevServer, file: string, source?: string): Promise<string> {
  if (source !== undefined) write(server.config.root, file, source);
  return outcome(server.transformRequest(`/${file}`));
}

/** The first line of an outcome: `"accepted"` or the code. */
const codeOf = (text: string): string => text.split("\n")[0] ?? "";

/** The code of each of `src/<name>.ts`, written as an import of `@me/<name>`. */
async function codes(server: ViteDevServer, names: readonly string[]): Promise<object> {
  const found: Record<string, string> = {};
  for (const name of names) {
    found[name] = codeOf(await ask(server, `src/${name}.ts`, importing(`@me/${name}`)));
  }
  return found;
}

/** Waits for the watcher: `file` is asked again until the server answers `expected`. */
function answers(
  server: ViteDevServer,
  file: string,
  expected: string,
  timeout = 20_000,
): Promise<void> {
  return vi.waitFor(async () => expect(codeOf(await ask(server, file))).toBe(expected), {
    timeout,
    interval: 100,
  });
}

describe("a build says which module a game forgot", { timeout: 240_000 }, () => {
  it("unlisted is refused", async () => {
    const root = game();
    install(root, THREE);
    write(root, "src/render.ts", importing(THREE));

    const dev = await ask(await serve(root), "src/render.ts");
    vi.stubEnv("NODE_ENV", "production");
    const built = await outcome(produce(root, "src/render.ts"));

    for (const refusal of [dev, built]) {
      expect(codeOf(refusal)).toBe(CODE);
      expect(refusal).toContain(`src/render.ts imports ${THREE}`);
      expect(refusal).toContain(`import rendererThree from "${THREE}/module"`);
      expect(refusal).toContain("modules: [rendererThree()]");
      expect(refusal).toContain(`plugins: [{ src: "${THREE}", export: "<its plugin>" }]`);
    }
    expect(built).not.toContain("Fix:");
    const written = `plugins: [{ src: "${THREE}", export: "<its plugin>" }]`;
    expect(built).toContain("<its plugin> is the name of the plugin the package exports");

    install(root, "@me/pack", { manifest: { gwen: { type: "kit" } } });
    const kit = await ask(await serve(root), "src/pack.ts", importing("@me/pack"));
    expect(kit).toContain('import pack from "@me/pack/module" and modules: [pack()]');
    expect(kit).not.toContain("plugins:");

    // Both ways out, as the message writes them, build a game: a new one each, as a config is
    // imported once per folder.
    const byPlugin = game(`modules: [], ${written.replace("<its plugin>", PLUGIN)}`);
    const byModule = game();
    follow(byModule, built);
    for (const applied of [byModule, byPlugin]) {
      install(applied, THREE);
      write(applied, "src/render.ts", importing(THREE));
      expect(await outcome(produceGame(applied, "src/render.ts"))).toBe("accepted");
    }
  });

  it("each form is refused", async () => {
    const root = game();
    install(root, THREE);
    const forms = {
      default: `import x from "${THREE}";\nexport const a = x;`,
      named: `import { run } from "${THREE}";\nexport const a = run;`,
      namespace: `import * as n from "${THREE}";\nexport const a = n;`,
      sideEffect: `import "${THREE}";`,
      empty: `import {} from "${THREE}";`,
      mixed: `import { type A, run } from "${THREE}";\nexport const a = run;`,
      subpath: `import { run } from "${THREE}/helper";\nexport const a = run;`,
      reexport: `export { run } from "${THREE}";`,
      star: `export * from "${THREE}";`,
      dynamic: `export const load = () => import("${THREE}");`,
      template: `export const load = () => import(\`${THREE}\`);`,
      require: `import x = require("${THREE}");\nexport const a = x;`,
    };
    const typesOnly = [
      `import type { A } from "${THREE}";`,
      `import { type B } from "${THREE}";`,
      `export type { C } from "${THREE}";`,
      `export { type D } from "${THREE}";`,
      `export type * from "${THREE}";`,
      "export const ok = 1;",
    ].join("\n");
    const server = await serve(root);

    const codes: Record<string, string> = {};
    for (const [name, source] of Object.entries(forms)) {
      codes[name] = codeOf(await ask(server, `src/${name}.ts`, source));
    }

    expect(codes).toEqual(Object.fromEntries(Object.keys(forms).map((name) => [name, CODE])));
    expect(await ask(server, "src/types-only.ts", typesOnly)).toBe("accepted");
  });

  it("the CLI names the import", async () => {
    const root = game();
    // The cases of `moduleBindingName` in gwenjs/cli, which writes this import for the game.
    const names = [
      [THREE, "rendererThree"],
      ["@gwenjs/platformer-2d", "platformer2d"],
      ["@me/2d-kit", "_2dKit"],
      ["@me/new", "newModule"],
      ["@me/Audio", "audio"],
      ["@me/---", "gwenModule"],
    ] as const;
    const server = await serve(root);

    for (const [index, [pkg, binding]] of names.entries()) {
      install(root, pkg);
      const refusal = await ask(server, `src/n${index}.ts`, importing(pkg));
      expect(refusal).toContain(`import ${binding} from "${pkg}/module"`);
      expect(refusal).toContain(`modules: [${binding}()]`);
    }
  });

  it("installed packages pass", async () => {
    const root = game(
      'modules: [listed(), kit(), sandbox({ modules: { off: false } }), renamed()], plugins: [{ src: "@me/planned/sub" }]',
      [
        'import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";',
        listing("listed", "@me/listed"),
        listing("brought", "@me/brought"),
        listing("deep", "@me/deep"),
        listing("renamed", "@me/renamed"),
        'const inner = defineGwenModule({ meta: { name: "inner" }, modules: () => ({ deep: deep() }), setup() {} });',
        'const kit = defineGwenModule({ meta: { name: "kit" }, modules: () => ({ brought: brought(), inner: inner() }), setup() {} });',
        'const sandbox = defineGwenModule({ meta: { name: "sandbox" }, modules: () => ({ off: optionalModule(async () => (await import("@me/off/module")).default()) }), setup() {} });',
      ],
    );
    const passing = ["listed", "brought", "deep", "renamed", "planned", "added"];
    for (const name of [...passing, "off"]) {
      install(root, `@me/${name}`, name === "renamed" ? { moduleName: "other-name" } : {});
    }
    write(
      root,
      "src/modules/local.ts",
      'import { defineGwenModule } from "@gwenjs/kit/module";\nexport default defineGwenModule({ meta: { name: "local" }, setup(_options, kit) { kit.addPlugin({ src: "@me/added" }); } });\n',
    );
    const server = await serve(root);

    for (const name of passing) {
      expect([name, await ask(server, `src/${name}.ts`, importing(`@me/${name}`))]).toEqual([
        name,
        "accepted",
      ]);
    }
    expect(codeOf(await ask(server, "src/off.ts", importing("@me/off")))).toBe(CODE);
  });

  it("unjudged imports pass", async () => {
    const root = game("modules: []", ['import "@me/thing/helper";']);
    const workspace = path.dirname(root);
    link(path.join(LINKED, "kit"), path.join(workspace, "node_modules", "@gwenjs", "kit"));
    install(workspace, "@me/thing");
    install(workspace, "@me/user", { plain: true });
    write(workspace, "node_modules/@me/user/index.js", 'export * from "@me/thing";\n');
    write(workspace, "outside.ts", importing("@me/thing"));
    write(root, "src/a.test.ts", importing("@me/thing"));
    write(root, "src/b.spec.ts", importing("@me/thing"));
    write(
      root,
      "src/framework.ts",
      'import "@gwenjs/renderer-core";\nimport "@gwenjs/camera-core";\nimport "@gwenjs/kit";\n',
    );
    write(
      root,
      "src/main.ts",
      'import "../../outside";\nimport "@me/user";\nimport "../gwen.config";\nimport "./a.test";\nimport "./b.spec";\nimport "./framework";\n',
    );

    expect(await outcome(produce(root, "src/main.ts"))).toBe("accepted");
    const server = await serve(root);
    for (const file of ["src/a.test.ts", "src/b.spec.ts", "src/framework.ts"]) {
      expect([file, await ask(server, file)]).toEqual([file, "accepted"]);
    }
    expect(await ask(server, "src/app.ts", 'import "@gwenjs/app";\n')).toBe("accepted");
    expect(codeOf(await ask(server, "src/plain.ts", importing("@me/thing")))).toBe(CODE);
  });

  it("Vitest passes", async () => {
    const root = game();
    install(root, "@me/thing");
    link(VITEST, path.join(root, "node_modules", "vitest"));
    write(root, "src/helper.ts", 'import { run } from "@me/thing";\nexport const value = run();\n');
    write(
      root,
      "src/use.test.ts",
      'import { run } from "@me/thing";\nimport { expect, it } from "vitest";\nimport { value } from "./helper";\nit("runs", () => expect([value, run()]).toEqual(["run:@me/thing", "run:@me/thing"]));\n',
    );
    const runner = await startVitest(
      "test",
      [],
      { root, config: false, watch: false, reporters: [{}] },
      { plugins: gwen({ root }), server: { host: "127.0.0.1" } },
    );
    try {
      const files = runner.state.getFiles();
      const errors = files.flatMap((file) => [
        ...(file.result?.errors ?? []).map((error) => error.message),
        ...file.tasks.flatMap((task) => (task.result?.errors ?? []).map((error) => error.message)),
      ]);
      expect([files.map((file) => file.result?.state), errors]).toEqual([["pass"], []]);
    } finally {
      await runner.close();
    }
    expect(codeOf(await outcome(produce(root, "src/helper.ts")))).toBe(CODE);
  });

  it("optional asks peers", async () => {
    const peers = {
      peerDependencies: {
        "@me/peer": "*",
        "@me/other": "*",
        "@me/extra": "*",
        "@gwenjs/renderer-core": "*",
      },
      peerDependenciesMeta: { "@me/extra": { optional: true } },
    };
    const fill = (root: string): void => {
      install(root, "@me/peer");
      install(root, "@me/other");
      install(root, "@me/extra");
      install(root, "@me/kit", {
        manifest: { gwen: { type: "kit", moduleOptional: true }, ...peers },
        moduleSource: [
          'import { defineGwenModule } from "@gwenjs/kit/module";',
          'import other from "@me/other/module";',
          'import peer from "@me/peer/module";',
          'export default defineGwenModule({ meta: { name: "@me/kit" }, modules: () => ({ peer: peer(), other: other() }), setup() {} });',
        ].join("\n"),
      });
      install(root, "@me/lib", {
        manifest: { gwen: { moduleOptional: true }, peerDependencies: { "@me/peer": "*" } },
      });
      install(root, "@me/off", { manifest: { gwen: { moduleOptional: false }, ...peers } });
      install(root, "@me/text", { manifest: { gwen: { moduleOptional: "true" }, ...peers } });
      // As pnpm: the peer sits beside the package, not in the `node_modules` of the game.
      const store = path.join(root, "node_modules", ".pnpm", "beside");
      install(store, "@me/hidden");
      install(store, "@me/beside", {
        manifest: { gwen: { moduleOptional: true }, peerDependencies: { "@me/hidden": "*" } },
      });
      const beside = path.join("node_modules", "@me", "beside");
      link(path.join(store, beside), path.join(root, beside));
      // A package linked from another folder: its peer is found in the game's own.
      const away = path.join(path.dirname(root), "away");
      install(away, "@me/linked", {
        manifest: { gwen: { moduleOptional: true }, ...peers },
        moduleSource: 'export default { meta: { name: "@me/linked" } };\n',
      });
      const linked = path.join("node_modules", "@me", "linked");
      link(path.join(away, linked), path.join(root, linked));
    };
    const listed = game("modules: [peer(), other()]", [
      listing("peer", "@me/peer"),
      listing("other", "@me/other"),
    ]);
    const bare = game();
    fill(listed);
    fill(bare);
    const server = await serve(listed);

    expect(await ask(server, "src/kit.ts", importing("@me/kit"))).toBe("accepted");
    expect(codeOf(await ask(server, "src/off.ts", importing("@me/off")))).toBe(CODE);
    expect(codeOf(await ask(server, "src/text.ts", importing("@me/text")))).toBe(CODE);
    expect(codeOf(await ask(server, "src/beside.ts", importing("@me/beside")))).toBe(CODE);
    // What was found beside a package is not found for the game: Vite's resolver fails.
    const direct = await ask(server, "src/hidden.ts", importing("@me/hidden")).catch(String);
    expect(direct).toContain("@me/hidden");
    expect(direct).not.toContain(CODE);
    const away = await ask(await serve(bare), "src/linked.ts", importing("@me/linked"));
    expect(codeOf(away)).toBe(CODE);
    const bareServer = await serve(bare);
    const refusal = await ask(bareServer, "src/kit.ts", importing("@me/kit"));
    expect(refusal).toContain('import kit from "@me/kit/module"');
    expect(refusal).toContain(
      '"@me/kit" is used without its module and needs "@me/peer" and "@me/other"',
    );
    expect(refusal).toContain(
      'import peer from "@me/peer/module", import other from "@me/other/module" and modules: [peer(), other()]',
    );
    expect(refusal).toContain(
      'Or list the kit, which brings them: import kit from "@me/kit/module" and modules: [kit()]',
    );
    expect(refusal).toContain('List "@me/peer" and "@me/other", or the kit "@me/kit", in');
    expect(refusal).not.toContain("@me/extra");
    expect(refusal).not.toContain("@gwenjs/renderer-core");
    expect(refusal).not.toContain("plugins:");
    const lib = await ask(bareServer, "src/lib.ts", importing("@me/lib"));
    expect(lib).toContain('"@me/lib" is used without its module and needs "@me/peer"');
    expect(lib).toContain('import peer from "@me/peer/module" and modules: [peer()]');
    expect(lib).not.toContain("which brings");
    expect(lib).not.toContain("@me/lib/module");

    // The peers listed, then in another game the kit: both build.
    for (const nth of [0, 1]) {
      const applied = game();
      fill(applied);
      // As `gwen add` leaves the game: the package gate reads the dependencies of a kit.
      const names = ["@me/kit", "@me/peer", "@me/other"];
      const dependencies = Object.fromEntries(names.map((name) => [name, "1.0.0"]));
      write(applied, "package.json", JSON.stringify({ type: "module", dependencies }));
      write(applied, "src/kit.ts", importing("@me/kit"));
      follow(applied, refusal, nth);
      expect(await outcome(produceGame(applied, "src/kit.ts"))).toBe("accepted");
    }
  });

  it("optional is bundled", async () => {
    const root = game();
    install(root, "@me/tools", { manifest: { gwen: { moduleOptional: true } } });
    install(root, "@me/strict");
    write(root, "src/main.ts", importing("@me/tools"));
    write(root, "src/strict.ts", importing("@me/strict"));

    expect(await outcome(produce(root, "src/main.ts"))).toBe("accepted");
    const assets = path.join(root, "dist", "assets");
    const bundle = readdirSync(assets).map((file) => readFileSync(path.join(assets, file), "utf8"));
    expect(bundle.join("\n")).toContain("run:@me/tools");
    expect(codeOf(await outcome(produce(root, "src/strict.ts")))).toBe(CODE);
  });

  it("a helper entry is no module", async () => {
    const root = game();
    // physics2d depends on it, the game does not: linked as pnpm would for a direct dependency.
    const physics = realpathSync(path.join(LINKED, "physics2d"));
    link(
      path.join(physics, "node_modules", "@gwenjs", "physics-core"),
      path.join(root, "node_modules", "@gwenjs", "physics-core"),
    );
    install(root, "@me/helper", { moduleSource: "export const defineHelper = () => 0;\n" });
    install(root, "@me/over", {
      manifest: {
        gwen: { moduleOptional: true },
        peerDependencies: { "@me/helper": "*", "@gwenjs/physics-core": "*" },
      },
    });
    install(root, "@me/strict");
    const server = await serve(root);

    for (const [file, pkg] of [
      ["src/helper.ts", "@me/helper"],
      ["src/over.ts", "@me/over"],
    ] as const) {
      expect([pkg, await ask(server, file, importing(pkg))]).toEqual([pkg, "accepted"]);
    }
    const core = 'import * as core from "@gwenjs/physics-core";\nexport const all = core;\n';
    expect(await ask(server, "src/core.ts", core)).toBe("accepted");
    expect(codeOf(await ask(server, "src/strict.ts", importing("@me/strict")))).toBe(CODE);
  });

  it("a package above the root", async () => {
    const above = (root: string): void => {
      const workspace = path.dirname(root);
      install(workspace, "@me/thing");
      rmSync(path.join(root, "node_modules", "@gwenjs", "physics2d"));
      for (const name of ["kit", "physics2d"]) {
        link(path.join(LINKED, name), path.join(workspace, "node_modules", "@gwenjs", name));
      }
    };
    const listed = game("modules: [thing(), physics2d()]", [
      listing("thing", "@me/thing"),
      listing("physics2d", "@gwenjs/physics2d"),
    ]);
    const bare = game('modules: [], engine: { variant: "physics2d" }');
    above(listed);
    above(bare);
    const body =
      'import { useDynamicBody } from "@gwenjs/physics2d";\nexport const b = useDynamicBody;\n';

    const accepting = await serve(listed);
    expect(await ask(accepting, "src/thing.ts", importing("@me/thing"))).toBe("accepted");
    expect(await ask(accepting, "src/body.ts", body)).toBe("accepted");
    const refusing = await serve(bare);
    expect(codeOf(await ask(refusing, "src/thing.ts", importing("@me/thing")))).toBe(CODE);
    expect(codeOf(await ask(refusing, "src/body.ts", body))).toBe(PHYSICS_CODE);
  });

  it("physics gets lines once", async () => {
    const body =
      'import { useDynamicBody } from "@gwenjs/physics2d";\nexport const b = useDynamicBody;\n';
    const light = game();
    const pinned = game('modules: [], engine: { variant: "physics2d" }');

    for (const root of [light, pinned]) {
      const server = await serve(root);
      for (const file of ["src/body.ts", "src/body.test.ts"]) {
        const refusal = await ask(server, file, body);
        expect(codeOf(refusal)).toBe(PHYSICS_CODE);
        expect(refusal).toContain('import physics2d from "@gwenjs/physics2d/module"');
        expect(refusal).toContain("modules: [physics2d()]");
        expect(refusal).not.toContain("plugins");
        expect(refusal).not.toContain(CODE);
      }
    }
  });

  it("package.json is read once", async () => {
    const root = game();
    install(root, "@me/late", { plain: true });
    install(root, "@me/early");
    const rewrite = (name: string, options: Package): void => {
      write(root, `node_modules/${name}/package.json`, manifestOf(name, options));
    };
    const server = await serve(root);
    /** A package that is absent fails in Vite's resolver, after the guard passed it. */
    const miss = await ask(server, "src/miss.ts", importing("@me/absent")).catch(String);
    expect(miss).toContain("@me/absent");
    expect(miss).not.toContain(CODE);
    expect(await ask(server, "src/late1.ts", importing("@me/late"))).toBe("accepted");
    expect(codeOf(await ask(server, "src/early1.ts", importing("@me/early")))).toBe(CODE);

    rewrite("@me/late", {});
    rewrite("@me/early", { plain: true });
    install(root, "@me/absent");

    expect(await ask(server, "src/late2.ts", importing("@me/late"))).toBe("accepted");
    expect(codeOf(await ask(server, "src/early2.ts", importing("@me/early")))).toBe(CODE);
    expect(codeOf(await ask(server, "src/found.ts", importing("@me/absent")))).toBe(CODE);
    await server.restart();
    expect(codeOf(await ask(server, "src/late3.ts", importing("@me/late")))).toBe(CODE);
    expect(await ask(server, "src/early3.ts", importing("@me/early"))).toBe("accepted");
  });

  it("a plugin file installs its package", async () => {
    const root = game();
    const installed = ["wrapped", "deep", "peer", "lib"];
    const left = ["typed", "nested", "tested"];
    for (const name of [...installed.slice(0, 3), ...left]) install(root, `@me/${name}`);
    install(root, "@me/lib", {
      manifest: { gwen: { moduleOptional: true }, peerDependencies: { "@me/peer": "*" } },
    });
    write(root, "src/plugins/wrapped.ts", wrapping("@me/wrapped"));
    write(root, "src/plugins/deep.ts", 'export { run as default } from "@me/deep/sub";\n');
    write(root, "src/plugins/peer.tsx", wrapping("@me/peer"));
    write(root, "src/plugins/typed.ts", `import type { A } from "@me/typed";\n${OWN_PLUGIN}`);
    write(root, "src/plugins/sub/nested.ts", wrapping("@me/nested"));
    write(root, "src/plugins/tested.test.ts", wrapping("@me/tested"));

    expect(await codes(await serve(root), [...installed, ...left])).toEqual({
      ...Object.fromEntries(installed.map((name) => [name, "accepted"])),
      ...Object.fromEntries(left.map((name) => [name, CODE])),
    });
    vi.stubEnv("NODE_ENV", "production");
    expect(await outcome(produceGame(root, "src/lib.ts"))).toBe("accepted");
  });

  it("plugins are read first", async () => {
    const root = game();
    install(root, "@me/wrapped");
    write(root, "src/plugins/wrapped.ts", wrapping("@me/wrapped"));
    write(root, "src/level.ts", importing("@me/wrapped"));
    // The importer is transformed before the plugin file it imports after the package.
    write(root, "src/main.ts", `${importing("@me/wrapped")}import "./plugins/wrapped";\n`);
    const server = await serve(root);

    expect(await ask(server, "src/level.ts")).toBe("accepted");
    expect(await ask(server, "src/plugins/wrapped.ts")).toBe("accepted");
    vi.stubEnv("NODE_ENV", "production");
    expect(await outcome(produce(root, "src/main.ts"))).toBe("accepted");
    // The plugin file is not in this build.
    expect(await outcome(produce(root, "src/level.ts"))).toBe("accepted");
  });

  it("a plugin file is followed live", async () => {
    const root = game();
    install(root, "@me/wrapped");
    write(root, "src/level.ts", importing("@me/wrapped"));
    const server = await serve(root, true);
    const plugin = "src/plugins/wrapped.ts";

    expect(codeOf(await ask(server, "src/level.ts"))).toBe(CODE);
    write(root, plugin, wrapping("@me/wrapped"));
    await answers(server, "src/level.ts", "accepted");
    write(root, plugin, OWN_PLUGIN);
    await answers(server, "src/level.ts", CODE);
    write(root, plugin, wrapping("@me/wrapped"));
    await answers(server, "src/level.ts", "accepted");
    rmSync(path.join(root, plugin));
    await answers(server, "src/level.ts", CODE);
  });

  it("the plugins folder is followed", async () => {
    const moved = game('modules: [], localPluginsDir: "src/ext"');
    const off = game("modules: [], localPluginsDir: false");
    for (const root of [moved, off]) {
      for (const name of ["a", "b"]) install(root, `@me/${name}`);
    }
    write(moved, "src/ext/a.ts", wrapping("@me/a"));
    write(moved, "src/plugins/b.ts", wrapping("@me/b"));
    write(off, "src/plugins/a.ts", wrapping("@me/a"));

    expect(await codes(await serve(moved), ["a", "b"])).toEqual({ a: "accepted", b: CODE });
    expect(await codes(await serve(off), ["a"])).toEqual({ a: CODE });
  });

  it("a broken plugin file shows itself", async () => {
    const root = game();
    for (const name of ["named", "other"]) install(root, `@me/${name}`);
    const plugin = "src/plugins/own.ts";
    write(root, plugin, OWN_PLUGIN);
    const server = await serve(root, true);
    expect(await codes(server, ["named"])).toEqual({ named: CODE });

    // The syntax error is typed on the running server.
    write(root, plugin, `${wrapping("@me/named")}const = ;\n`);
    expect(await codes(server, ["named", "other"])).toEqual({
      named: "accepted",
      other: "accepted",
    });
    vi.stubEnv("NODE_ENV", "production");
    const built = await produceGame(root, "src/other.ts").then(() => "accepted", String);
    expect(built).toContain("VITE:TRANSFORM_PARSE_FAILED");
    expect(built).toContain(plugin);

    write(root, plugin, OWN_PLUGIN);
    await answers(server, "src/named.ts", CODE);
    await answers(server, "src/other.ts", CODE);
  });

  it("a save the watcher drops still counts", async () => {
    const root = game();
    install(root, "@me/wrapped");
    const plugin = "src/plugins/wrapped.ts";
    write(root, plugin, wrapping("@me/wrapped"));
    write(root, "src/level.ts", importing("@me/wrapped"));
    // No file watching: the test gives the server the events that the watcher of vite gives.
    const server = await serve(root);
    expect(await ask(server, "src/level.ts")).toBe("accepted");

    // A first save is told. The importer is judged again and cached.
    server.watcher.emit("change", path.join(root, plugin));
    expect(await ask(server, "src/level.ts")).toBe("accepted");
    // A second save within 50 ms: that watcher tells nothing.
    write(root, plugin, OWN_PLUGIN);

    await answers(server, "src/level.ts", CODE);
  });

  it("only a plugin file judges the importers again", async () => {
    const root = game();
    const plugin = "src/plugins/own.ts";
    write(root, plugin, OWN_PLUGIN);
    write(root, "src/level.ts", "export const ok = 1;\n");
    const server = await serve(root);
    expect(await ask(server, "src/level.ts")).toBe("accepted");
    const level = await server.environments.client.moduleGraph.getModuleByUrl("/src/level.ts");
    const cached = (): boolean => Boolean(level?.transformResult);
    // The test sends the events: our listener is under test, not the watcher. Each one is read
    // before anything is awaited, so the second judgement, 100 ms later, cannot stand in.
    const send = (name: "add" | "change", file: string, source: string): void => {
      write(root, file, source);
      server.watcher.emit(name, path.join(root, file));
    };

    for (const file of ["own.test.ts", "own.d.ts", "sub/nested.ts"]) {
      send("add", `src/plugins/${file}`, OWN_PLUGIN);
      expect([file, cached()]).toEqual([file, true]);
    }
    send("change", plugin, `${OWN_PLUGIN}// saved\n`);
    expect(cached()).toBe(false);
  });

  it("logger providers install", async () => {
    const root = game('modules: [], logger: { providers: [{ src: "@me/log/sub" }] }');
    for (const name of ["log", "other"]) install(root, `@me/${name}`);

    expect(await codes(await serve(root), ["log", "other"])).toEqual({
      log: "accepted",
      other: CODE,
    });
  });

  it("a wrapped physics stays refused", async () => {
    const root = game('modules: [], engine: { variant: "physics2d" }');
    install(root, "@me/wrapped");
    write(
      root,
      "src/plugins/physics.ts",
      `import { useDynamicBody } from "@gwenjs/physics2d";\n${wrapping("@me/wrapped")}export const body = useDynamicBody;\n`,
    );
    const body =
      'import { useDynamicBody } from "@gwenjs/physics2d";\nexport const b = useDynamicBody;\n';
    const server = await serve(root);

    expect(codeOf(await ask(server, "src/body.ts", body))).toBe(PHYSICS_CODE);
    expect(await codes(server, ["wrapped"])).toEqual({ wrapped: "accepted" });
  });

  it("refused restart keeps the folder", async () => {
    const root = game();
    install(root, "@me/wrapped");
    write(root, "src/plugins/wrapped.ts", wrapping("@me/wrapped"));
    const server = await serve(root);
    const logs: string[] = [];
    server.config.logger.error = (message) => {
      logs.push(message);
    };

    // It loads, then a Vite plugin of the game refuses the new server.
    writeConfig(
      root,
      'modules: [], localPluginsDir: false, vite: { plugins: [{ name: "x", configureServer() { throw new Error("late"); } }] }',
    );
    await server.restart();

    expect(logs).toContain("server restart failed");
    expect(await codes(server, ["wrapped"])).toEqual({ wrapped: "accepted" });
  });

  it("refused restart keeps", async () => {
    const root = game("modules: [thing()]", [listing("thing", "@me/thing")]);
    install(root, "@me/thing");
    install(root, "@me/other");
    const server = await serve(root);
    const logs: string[] = [];
    server.config.logger.error = (message) => {
      logs.push(message);
    };

    // It loads, then a Vite plugin of the game refuses the new server.
    writeConfig(
      root,
      'modules: [], vite: { plugins: [{ name: "x", configureServer() { throw new Error("late"); } }] }',
    );
    await server.restart();

    expect(logs).toContain("server restart failed");
    expect(await ask(server, "src/thing.ts", importing("@me/thing"))).toBe("accepted");
    expect(codeOf(await ask(server, "src/other.ts", importing("@me/other")))).toBe(CODE);
  });
});

/** A watcher that reads the disk as on Linux, on every system: no fsevents. */
const NODE_FS = { useFsEvents: false, usePolling: false };
const PLUGIN_FILE = "src/plugins/wrapped.ts";

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for `check`, while the disk is held: the watcher of vite cannot answer for long. */
function soon(check: () => void): Promise<void> {
  return vi.waitFor(check, { timeout: 5_000, interval: 20 });
}

/** A game whose `src/level.ts` imports `@me/wrapped`, with one plugin file of its own. */
function levelGame(config?: string): string {
  const root = game(config);
  install(root, "@me/wrapped");
  write(root, "src/level.ts", importing("@me/wrapped"));
  write(root, "src/plugins/own.ts", OWN_PLUGIN);
  return root;
}

/** The first scan of `root` and of its `src` does not end before the test does. */
function holdSource(root: string): void {
  const src = path.join(root, "src");
  disk.hold((file) => file === root || file === src || file.startsWith(src + path.sep));
}

/** The reason of a file list change sent to the page. */
function listChange(payload: HotPayload): string | undefined {
  if (payload.type !== "custom") return undefined;
  const data: unknown = payload.data;
  if (typeof data !== "object" || data === null) return undefined;
  if (!("code" in data) || !("reason" in data)) return undefined;
  return data.code === "VITE:HMR_FILE_LIST_CHANGED" ? String(data.reason) : undefined;
}

/** Puts in `told` each file list change the server sends, also after a restart. */
function recorder(told: string[]): Plugin {
  return {
    name: "test:record",
    configureServer(server) {
      const send = server.ws.send.bind(server.ws);
      server.ws.send = (payload: HotPayload) => {
        const reason = listChange(payload);
        if (reason !== undefined) told.push(reason);
        send(payload);
      };
    },
  };
}

/** The reads of `folder` from now: `all` of what is in it, `lists` of the folder itself. */
function readsOf(folder: string, onList: () => void = () => {}) {
  const count = { all: 0, lists: 0 };
  restores.push(
    disk.countReads(folder, (call, file) => {
      count.all += 1;
      if (call !== "readdirSync" || file !== folder) return;
      count.lists += 1;
      onList();
    }),
  );
  return count;
}

/** Waits for the end of the comparisons of a folder: 300 ms without a read of it. */
function ended(reads: { all: number }): Promise<void> {
  return vi.waitFor(
    async () => {
      const before = reads.all;
      await pause(300);
      expect(reads.all).toBe(before);
    },
    { timeout: 10_000 },
  );
}

/** The code of a virtual list module. */
async function listed(server: ViteDevServer, id = "virtual:gwen/local-plugins"): Promise<string> {
  return (await server.environments.client.transformRequest(id))?.code ?? "";
}

/** Saves `file` five times a second until the test ends. */
function rewrite(root: string, file: string): void {
  let turn = 0;
  const timer = setInterval(() => write(root, file, `// ${(turn += 1)}\n`), 200);
  restores.push(() => clearInterval(timer));
}

describe("a save made while the dev server starts is followed", { timeout: 60_000 }, () => {
  it("hole edit", async () => {
    const root = levelGame();
    write(root, PLUGIN_FILE, wrapping("@me/wrapped"));
    holdSource(root);
    const server = await serve(root, NODE_FS);
    expect(await ask(server, "src/level.ts")).toBe("accepted");

    write(root, PLUGIN_FILE, OWN_PLUGIN);

    await answers(server, "src/level.ts", CODE, 5_000);
  });

  it("hole create", async () => {
    const root = levelGame();
    holdSource(root);
    const told: string[] = [];
    const server = await serve(root, NODE_FS, [recorder(told)]);
    expect(codeOf(await ask(server, "src/level.ts"))).toBe(CODE);
    expect(await listed(server)).not.toContain("wrapped.ts");

    write(root, PLUGIN_FILE, wrapping("@me/wrapped"));

    await soon(() => expect(told).toEqual([`${PLUGIN_FILE} was added`]));
    await answers(server, "src/level.ts", "accepted", 5_000);
    expect(await listed(server)).toContain("wrapped.ts");
    await pause(500);
    expect(told).toEqual([`${PLUGIN_FILE} was added`]);
  });

  it("given while read", async () => {
    const root = levelGame();
    const own = path.join(root, "src/plugins/own.ts");
    // The folder is listed, and its read goes on: `own.ts` is not stat yet.
    disk.hold((file) => file === own);
    const told: string[] = [];
    const server = await serve(root, NODE_FS, [recorder(told)]);
    const folder = path.join(root, "src/plugins");
    await pause(200);

    write(root, PLUGIN_FILE, OWN_PLUGIN);
    await soon(() => expect(server.watcher.getWatched()[folder] ?? []).toContain("wrapped.ts"));
    // The read ends with a list made before the file: the watcher drops it.
    disk.release();

    await pause(600);
    expect(told).toEqual([`${PLUGIN_FILE} was added`]);
    expect(server.watcher.getWatched()[folder]).toContain("wrapped.ts");
    rmSync(path.join(root, PLUGIN_FILE));
    await soon(() => expect(told.at(-1)).toBe(`${PLUGIN_FILE} was removed`));
    expect(told).toHaveLength(2);
  });

  it("hole remove", async () => {
    const root = levelGame();
    write(root, PLUGIN_FILE, wrapping("@me/wrapped"));
    holdSource(root);
    const told: string[] = [];
    const server = await serve(root, NODE_FS, [recorder(told)]);
    expect(await ask(server, "src/level.ts")).toBe("accepted");
    expect(await listed(server)).toContain("wrapped.ts");

    rmSync(path.join(root, PLUGIN_FILE));

    await soon(() => expect(told).toEqual([`${PLUGIN_FILE} was removed`]));
    await answers(server, "src/level.ts", CODE, 5_000);
    expect(await listed(server)).not.toContain("wrapped.ts");
    await pause(500);
    expect(told).toEqual([`${PLUGIN_FILE} was removed`]);
  });

  it("missed file", async () => {
    const root = game();
    install(root, "@me/wrapped");
    write(root, "src/level.ts", importing("@me/wrapped"));
    const level = path.join(root, "src/level.ts");
    disk.hold((file) => file === level);
    const folder = path.join(root, "src/plugins");
    const reads = readsOf(folder);
    const server = await serve(root, { usePolling: true, interval: 50 });
    // `src` is listed by now, and not watched yet: `level.ts` is still to be read.
    await pause(300);

    write(root, PLUGIN_FILE, wrapping("@me/wrapped"));

    await soon(() => expect(server.watcher.getWatched()[folder] ?? []).toContain("wrapped.ts"));
    await ended(reads);
    expect(await ask(server, "src/level.ts")).toBe("accepted");
    write(root, PLUGIN_FILE, OWN_PLUGIN);
    await answers(server, "src/level.ts", CODE, 5_000);
  });

  it("hole actor", async () => {
    const root = game();
    write(root, "src/actors/hero.ts", "export const Hero = 1;\n");
    holdSource(root);
    const told: string[] = [];
    const plugins = gwenVitePlugin({ actors: {}, layout: {} });
    const server = await serve(root, NODE_FS, [recorder(told)], plugins);
    expect(await listed(server, "virtual:gwen/actors")).not.toContain("boss.ts");

    write(root, "src/actors/enemies/boss.ts", "export const Boss = 1;\n");

    const added = ["src/actors/enemies/boss.ts was added"];
    await soon(() => expect(told).toEqual(added));
    await pause(500);
    expect(told).toEqual(added);
    expect(await listed(server, "virtual:gwen/actors")).toContain("enemies/boss.ts");
  });

  it("hole layout", async () => {
    const root = game();
    const layout = (name: string): string =>
      `import { defineLayout } from "@gwenjs/core/actor";\nexport const ${name} = defineLayout(() => ({}));\n`;
    write(root, "src/layouts/first.ts", layout("First"));
    holdSource(root);
    const told: string[] = [];
    // No actors and no local plugins: only the lists of the layouts can tell the page.
    const plugins = gwenVitePlugin({ layout: {}, localPlugins: false });
    const server = await serve(root, NODE_FS, [recorder(told)], plugins);
    expect(await listed(server, "virtual:gwen/layouts")).not.toContain("Arena");

    write(root, "src/layouts/levels/arena.ts", layout("Arena"));

    const added = ["src/layouts/levels/arena.ts was added"];
    await soon(() => expect(told).toEqual(added));
    await pause(500);
    expect(told).toEqual(added);
    expect(await listed(server, "virtual:gwen/layouts")).toContain("Arena");
  });

  it("idle after end", async () => {
    const root = levelGame();
    holdSource(root);
    const folder = path.join(root, "src/plugins");
    // At each comparison: did the watcher hold the file of the folder? No server during the start.
    const holding: boolean[] = [];
    const reads = readsOf(folder, () => {
      holding.push(servers[0]?.watcher.getWatched()[folder]?.includes("own.ts") === true);
    });
    await serve(root, NODE_FS);
    await soon(() => expect(holding.length).toBeGreaterThan(2));

    disk.release();

    await ended(reads);
    expect(holding.filter(Boolean)).toHaveLength(2);
    const after = reads.all;
    await pause(500);
    expect(reads.all).toBe(after);
  });

  it("gives up unheld", async () => {
    const told: string[] = [];
    const watched = (root: string): string => path.join(root, "src/plugins");

    // Ignored by the watcher: never held, never told. 1 s with nothing new, then no comparison.
    const ignored = levelGame();
    const never = readsOf(watched(ignored));
    rewrite(ignored, "src/plugins/gen.ts");
    await serve(ignored, { ...NODE_FS, ignored: [watched(ignored)] }, [recorder(told)]);
    await ended(never);
    expect(never.lists).toBeGreaterThan(20);

    // Its `stat` never comes: saving it does not put off the stop. An editor's copy is ignored.
    const hung = levelGame();
    write(hung, "src/plugins/p.ts", OWN_PLUGIN);
    disk.hold((file) => file === path.join(watched(hung), "p.ts"));
    const kept = readsOf(watched(hung));
    await serve(hung, NODE_FS, [recorder(told)]);
    rewrite(hung, "src/plugins/p.ts");
    rewrite(hung, "src/plugins/own.ts~");
    await ended(kept);

    const unreadable = levelGame();
    holdSource(unreadable);
    const locked = readsOf(watched(unreadable));
    await serve(unreadable, NODE_FS, [recorder(told)]);
    try {
      chmodSync(watched(unreadable), 0o000);
      disk.release();
      await ended(locked);
      expect(locked.lists).toBeGreaterThan(20);
    } finally {
      chmodSync(watched(unreadable), 0o755);
    }

    const brief = levelGame();
    holdSource(brief);
    const gone = readsOf(watched(brief));
    await serve(brief, NODE_FS, [recorder(told)]);
    write(brief, PLUGIN_FILE, OWN_PLUGIN);
    rmSync(path.join(brief, PLUGIN_FILE));
    disk.release();
    await ended(gone);
    expect(gone.lists).toBeGreaterThan(1);

    expect(told).toEqual([]);
  });

  it("gives up missing", async () => {
    const root = game('modules: [], localPluginsDir: "src/ext/deep"');
    const reads = readsOf(path.join(root, "src/ext/deep"));
    const told: string[] = [];
    await serve(root, NODE_FS, [recorder(told)]);

    await ended(reads);

    expect(reads.lists).toBeGreaterThan(20);
    expect(told).toEqual([]);
  });

  it("close stops it", async () => {
    const root = levelGame();
    holdSource(root);
    const reads = readsOf(path.join(root, "src/plugins"));
    const server = await serve(root, NODE_FS);
    await soon(() => expect(reads.lists).toBeGreaterThan(1));

    await server.close();

    const closed = reads.all;
    await pause(500);
    expect(reads.all).toBe(closed);
  });

  it("off when disabled", async () => {
    // The watcher holds nothing, so a comparison that started would still run.
    const comparisons = async (
      config: string | undefined,
      watched: boolean | ServerOptions["watch"],
      base?: PluginOption,
    ): Promise<number> => {
      const root = levelGame(config);
      holdSource(root);
      const reads = readsOf(path.join(root, "src/plugins"));
      await serve(root, watched, [], base);
      // The start reads the folder too: only what comes after counts.
      const atStart = reads.lists;
      await pause(300);
      return reads.lists - atStart;
    };

    expect(await comparisons(undefined, NODE_FS)).toBeGreaterThan(1);
    expect(await comparisons(undefined, false)).toBe(0);
    expect(await comparisons("modules: [], localPluginsDir: false", NODE_FS)).toBe(0);
    const unfollowed = gwenVitePlugin({ localPlugins: { hmr: false } });
    expect(await comparisons(undefined, NODE_FS, unfollowed)).toBe(0);
  });

  it("told once when live", async () => {
    const root = levelGame();
    write(root, "src/plugins/o.ts", OWN_PLUGIN);
    const folder = path.join(root, "src/plugins");
    const added = path.join(folder, "p.ts");
    disk.hold((file) => file === added);
    const told: string[] = [];
    // `o.ts` is never held, so the comparisons go on while the watcher follows the folder.
    const ignored = [path.join(folder, "o.ts")];
    const server = await serve(root, { ...NODE_FS, ignored }, [recorder(told)]);
    await soon(() => expect(server.watcher.getWatched()[folder] ?? []).toContain("own.ts"));
    await pause(100);
    const expected = ["src/plugins/p.ts was added"];

    write(root, "src/plugins/p.ts", OWN_PLUGIN);
    await soon(() => expect(told).toEqual(expected));
    disk.release();
    await pause(500);
    expect(told).toEqual(expected);

    write(root, "src/plugins/q.ts", OWN_PLUGIN);
    expected.push("src/plugins/q.ts was added");
    await pause(500);
    expect(told).toEqual(expected);

    rmSync(path.join(folder, "q.ts"));
    expected.push("src/plugins/q.ts was removed");
    await pause(500);
    expect(told).toEqual(expected);
  });

  it("once after restart", async () => {
    const root = levelGame();
    holdSource(root);
    const told: string[] = [];
    const server = await serve(root, NODE_FS, [recorder(told)]);
    const old = server.watcher;

    await server.restart();

    // What the comparisons of the old server ask its watcher, from now.
    let asked = 0;
    const getWatched = old.getWatched.bind(old);
    old.getWatched = () => {
      asked += 1;
      return getWatched();
    };
    write(root, PLUGIN_FILE, OWN_PLUGIN);
    await soon(() => expect(told).toEqual([`${PLUGIN_FILE} was added`]));
    await pause(500);
    expect(told).toEqual([`${PLUGIN_FILE} was added`]);
    expect(asked).toBe(0);
  });

  it("moved folder", async () => {
    const root = levelGame();
    write(root, "src/ext/z.ts", OWN_PLUGIN);
    holdSource(root);
    const told: string[] = [];
    const server = await serve(root, NODE_FS, [recorder(told)]);

    writeConfig(root, 'modules: [], localPluginsDir: "src/ext"');
    await server.restart();
    await pause(300);
    expect(told).toEqual([]);
    write(root, "src/ext/y.ts", OWN_PLUGIN);
    await soon(() => expect(told).toEqual(["src/ext/y.ts was added"]));

    writeConfig(root, "modules: [], localPluginsDir: false");
    await server.restart();
    const reads = readsOf(path.join(root, "src"));
    write(root, "src/ext/x.ts", OWN_PLUGIN);
    await pause(500);
    expect(reads.all).toBe(0);
    expect(told).toEqual(["src/ext/y.ts was added"]);
  });
});
