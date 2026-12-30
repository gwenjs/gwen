/**
 * @file The kit of the page "Writing a kit": the real conformance check, the real modules it brings,
 * and a real strict `pnpm install` of its tarball in a game outside of the workspace.
 * Needs `pnpm build:ts`.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import { afterEach, describe, expect, it } from "vitest";

import {
  builtKit,
  FIXTURE,
  folder,
  hasFixture,
  linkedGame,
  MODULES,
  removeFolders,
  write,
  writeRenderer,
} from "./first-kit-setup.ts";

const CLI = path.join(MODULES, "@gwenjs/plugin-conformance/dist/cli.js");
/** A version every `^1.0.0-alpha.0` peer accepts, as the stack stamps the framework. */
const STAMP = "1.0.0-integration.20200101000000.g0000000";
const PHYSICS = "@gwenjs/physics2d";
const STRICT = `strict-peer-dependencies=true
auto-install-peers=false
hoist=false
public-hoist-pattern=
`;
const BUILD = `import { gwen } from "@gwenjs/vite";
import { build } from "vite";
const root = process.cwd();
await build({
  root,
  configFile: false,
  logLevel: "warn",
  mode: "production",
  plugins: gwen({ root }),
  build: { outDir: "dist", rollupOptions: { input: { index: \`\${root}/.gwen/index.html\` } } },
});
`;

afterEach(removeFolders);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** A section of a `package.json`, empty when it has none. */
function section(manifest: unknown, name: string): Record<string, unknown> {
  const found = record(manifest) ? manifest[name] : undefined;
  return record(found) ? found : {};
}

function manifestOf(dir: string): Record<string, unknown> {
  const found: unknown = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  return record(found) ? found : {};
}

/** The modules a game installs, in order, and the plugins the kit and its plugin declare. */
async function installed(root: string) {
  const app = new GwenApp();
  await app.setupModules(await resolveGwenConfig(root), { root });
  return {
    modules: app.modules.map((module) => module.name),
    // The framework declares its own beside them when a module implements `visual`.
    plugins: app.pluginDeclarations
      .map((declaration) => declaration.src)
      .filter((src) => src === PHYSICS || src === "coins-kit"),
  };
}

/** Run a command in `cwd`, without the settings the `pnpm` of this test run exports. */
async function run(cwd: string, command: string, args: readonly string[]) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^p?npm_config_/i.test(key)),
  );
  const child = spawn(command, args, { cwd, env });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));
  const status = await new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  return { status, output };
}

/** `pnpm pack` of `dir` into `out`: the path of the tarball. */
async function pack(dir: string, out: string): Promise<string> {
  mkdirSync(out, { recursive: true });
  const before = new Set(readdirSync(out));
  const packed = await run(dir, "pnpm", ["pack", "--pack-destination", out]);
  const made = readdirSync(out).filter((file) => !before.has(file));
  expect({ status: packed.status, made: made.length }, packed.output).toEqual({
    status: 0,
    made: 1,
  });
  return path.join(out, made[0] ?? "");
}

/**
 * The framework packages that `names` need, each packed at `STAMP` from a copy: its `workspace:`
 * ranges are rewritten to the stamp, and the package of the workspace is not touched.
 */
async function packFramework(names: readonly string[], out: string) {
  const tarballs = new Map<string, string>();
  // A name this package does not link, such as `physics-core`, comes as the peer of another one.
  const linked = names.map((name) => ({ name, from: path.join(MODULES, name) }));
  const queue = linked.filter(({ from }) => existsSync(from));
  for (const { name, from } of queue) {
    if (tarballs.has(name)) continue;
    const source = realpathSync(from);
    const copy = path.join(folder(), "package");
    const manifest = manifestOf(source);
    const files = Array.isArray(manifest.files) ? manifest.files.map(String) : [];
    for (const file of files.filter((each) => !each.startsWith("!"))) {
      const entry = path.join(source, file);
      if (existsSync(entry)) cpSync(entry, path.join(copy, file), { recursive: true });
    }
    delete manifest.devDependencies;
    delete manifest.scripts;
    manifest.version = STAMP;
    for (const part of ["dependencies", "peerDependencies"]) {
      const ranges = section(manifest, part);
      for (const [dependency, range] of Object.entries(ranges)) {
        if (!dependency.startsWith("@gwenjs/")) continue;
        queue.push({ name: dependency, from: path.join(source, "node_modules", dependency) });
        if (String(range).startsWith("workspace:")) {
          ranges[dependency] = range === "workspace:^" ? `^${STAMP}` : STAMP;
        }
      }
    }
    write(copy, "package.json", JSON.stringify(manifest));
    tarballs.set(name, await pack(copy, out));
  }
  return tarballs;
}

/**
 * The game of the fixture on the tarballs, with strict peers and no hoisting. `without` leaves a
 * package out of the game: of its dependencies and of the overrides.
 */
function strictGame(framework: ReadonlyMap<string, string>, kit: string, without?: string): string {
  const root = path.join(folder(), "game");
  cpSync(path.join(FIXTURE, "game"), root, { recursive: true });
  const manifest = manifestOf(root);
  const tarballs = new Map([...framework, ["coins-kit", kit]]);
  if (without !== undefined) tarballs.delete(without);
  const dependencies = section(manifest, "dependencies");
  if (without !== undefined) delete dependencies[without];
  for (const name of Object.keys(dependencies)) {
    const tarball = tarballs.get(name);
    if (tarball !== undefined) dependencies[name] = `file:${tarball}`;
  }
  tarballs.delete("coins-kit");
  const overrides = Object.fromEntries([...tarballs].map(([name, file]) => [name, `file:${file}`]));
  // `@emnapi/*` are peers of a WASI binding that `oxc-parser`, a dependency of `@gwenjs/vite`, lists
  // as optional: pnpm asks for them on every platform. They are no package of the kit or of GWEN.
  const pnpm = { overrides, peerDependencyRules: { ignoreMissing: ["@emnapi/*"] } };
  write(root, "package.json", JSON.stringify({ ...manifest, pnpm }));
  write(root, ".npmrc", STRICT);
  write(root, "build.mjs", BUILD);
  write(
    root,
    ".gwen/index.html",
    `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  );
  return root;
}

describe("the first kit", { timeout: 240_000 }, () => {
  it("the first kit passes the kit profile", () => {
    expect(existsSync(CLI), "the conformance command").toBe(true);
    expect(hasFixture("kit/package.json"), "the kit of the fixture").toBe(true);
    const kit = builtKit();

    const checked = spawnSync(process.execPath, [CLI, "check", "--profile", "kit"], {
      cwd: kit,
      encoding: "utf8",
    });

    expect({ status: checked.status, report: checked.stdout }, checked.stderr).toEqual({
      status: 0,
      report: expect.stringMatching(/^CONFORMANCE: 0 findings \(\d+ checks\)\n$/),
    });
  });

  it("the first kit brings physics2d and one optional slot", async () => {
    expect(hasFixture("kit/package.json"), "the kit of the fixture").toBe(true);
    const kit = builtKit();
    const manifest = manifestOf(kit);
    const built = (file: string): string => readFileSync(path.join(kit, "dist", file), "utf8");

    expect(manifest.gwen).toEqual({ type: "kit", hookNamespace: "coins" });
    expect(Object.keys(section(manifest, "peerDependencies"))).toContain(PHYSICS);
    expect(Object.keys(section(manifest, "peerDependenciesMeta"))).not.toContain(PHYSICS);
    // The rules are in "." and need no renderer. The ready actor has its own entry, and draws.
    expect(built("index.js")).toContain(`"${PHYSICS}"`);
    expect(built("index.js")).not.toContain("#gwen/visual");
    expect(built("coin.js")).toContain('"#gwen/visual"');

    expect(await installed(linkedGame(kit, true))).toEqual({
      modules: [PHYSICS, "@gwenjs/renderer-html", "coins-kit"],
      plugins: [PHYSICS, "coins-kit"],
    });
    // The slot turned off, in a game that does not have its package: it is never loaded.
    const off = linkedGame(kit, false);
    const config = readFileSync(path.join(off, "gwen.config.ts"), "utf8");
    write(
      off,
      "gwen.config.ts",
      config.replace("coins()", "coins({ modules: { renderer: false } })"),
    );
    expect(await installed(off)).toEqual({
      modules: [PHYSICS, "coins-kit"],
      plugins: [PHYSICS, "coins-kit"],
    });
  });

  it("a strict pnpm game builds with the packed first kit", async () => {
    expect(hasFixture("game/package.json"), "the game of the fixture").toBe(true);
    const out = folder();
    const wanted = Object.keys(section(manifestOf(path.join(FIXTURE, "game")), "dependencies"));
    const names = wanted.filter(
      (name) => name.startsWith("@gwenjs/") && name !== "@gwenjs/renderer-html",
    );
    const framework = await packFramework(names, path.join(out, "framework"));
    expect([...framework.keys()]).toEqual(expect.arrayContaining(names));
    const renderer = path.join(folder(), "renderer-html");
    writeRenderer(renderer);
    framework.set("@gwenjs/renderer-html", await pack(renderer, path.join(out, "renderer")));
    const kit = await pack(builtKit(), path.join(out, "kit"));

    const game = strictGame(framework, kit);
    const install = await run(game, "pnpm", ["install", "--prefer-offline"]);
    expect(install.status, install.output).toBe(0);
    const build = await run(game, process.execPath, ["build.mjs"]);
    expect(build.status, build.output).toBe(0);
    const files = readdirSync(path.join(game, "dist"), { recursive: true, encoding: "utf8" });
    const bundle = files
      .filter((file) => file.endsWith(".js"))
      .map((file) => readFileSync(path.join(game, "dist", file), "utf8"))
      .join("\n");
    expect(bundle).toContain("coins:coin");
    expect(bundle).toContain("coins:purse");

    // The same game without the required peer of the kit: the install itself refuses it.
    const short = strictGame(framework, kit, PHYSICS);
    const refused = await run(short, "pnpm", ["install", "--prefer-offline"]);
    expect(refused.status, refused.output).not.toBe(0);
    expect(refused.output).toContain("ERR_PNPM_PEER_DEP_ISSUES");
    expect(refused.output).toContain(`missing peer ${PHYSICS}`);
  });
});
