/**
 * The warning on the versions out of the range of a kit that the game chose itself, in a real build
 * and a real dev server of a game folder.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createLogger, type Logger, type ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";

const TIMEOUT = 60_000;
const PAGE =
  '<!doctype html><html><body><script type="module" src="/main.ts"></script></body></html>';
const CONFIG = "export default {};\n";

const roots: string[] = [];
const servers: ViteDevServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** The version installed of each plugin: `fix-file` by `file:`, `fix-link` by `link:`. */
interface Versions {
  readonly file?: string;
  readonly link?: string;
}

/** Writes `<folder>/package.json`. */
function manifest(folder: string, content: object): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), JSON.stringify(content));
}

/** Writes the manifest of the plugin `name` at `version` in `folder`. */
function plugin(folder: string, name: string, version: string): void {
  manifest(folder, { name, version, exports: { "./module": "./module.js" } });
}

/**
 * A game folder. With `versions`, it lists the kit `fix-kit`, which asks `^1.0.0` of each of them,
 * and each plugin at its version.
 */
function game(versions?: Versions): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-chosen-packages-")));
  roots.push(root);
  writeFileSync(join(root, "index.html"), PAGE);
  writeFileSync(join(root, "main.ts"), 'console.log("the game");\n');
  writeFileSync(join(root, "gwen.config.ts"), CONFIG);
  if (versions === undefined) return root;

  const { file, link } = versions;
  const dependencies: Record<string, string> = { "fix-kit": "1.0.0" };
  const peers: Record<string, string> = {};
  const installed = join(root, "node_modules");
  if (file !== undefined) {
    dependencies["fix-file"] = "file:./copies/fix-file";
    peers["fix-file"] = "^1.0.0";
    plugin(join(installed, "fix-file"), "fix-file", file);
  }
  if (link !== undefined) {
    dependencies["fix-link"] = "link:./copies/fix-link";
    peers["fix-link"] = "^1.0.0";
    const copy = join(root, "copies", "fix-link");
    plugin(copy, "fix-link", link);
    mkdirSync(dirname(join(installed, "fix-link")), { recursive: true });
    symlinkSync(copy, join(installed, "fix-link"), "dir");
  }
  manifest(root, { type: "module", dependencies });
  manifest(join(installed, "fix-kit"), {
    name: "fix-kit",
    version: "1.0.0",
    gwen: { type: "kit" },
    peerDependencies: peers,
  });
  return root;
}

/** The warning of the version `installed` of `name`. */
function warning(name: string, installed: string): string {
  return `[gwen-vite] "fix-kit" asks for "${name}" ^1.0.0, and ${installed} is installed. The build goes on: the game chose this copy.`;
}

/** A logger that keeps the warnings of `@gwenjs/vite`. */
function collectingLogger(): { logger: Logger; warnings: string[] } {
  const warnings: string[] = [];
  const logger: Logger = {
    ...createLogger("silent"),
    warn: (message) => {
      if (message.includes("[gwen-vite]")) warnings.push(message);
    },
  };
  return { logger, warnings };
}

/** Builds `root` in memory: its warnings, and whether the output holds the game. */
async function buildGame(root: string, options: { root?: string }) {
  const { logger, warnings } = collectingLogger();
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    customLogger: logger,
    plugins: gwen(options),
    build: { write: false, minify: false, rolldownOptions: { external: [/^@gwenjs\//] } },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const built = outputs
    .flatMap((each) => ("output" in each ? each.output : []))
    .some((file) => file.type === "chunk" && file.code.includes("the game"));
  return { warnings, built };
}

/** A dev server of `root`, what it warns at its start and at each restart, and what it logs. */
async function serveGame(root: string) {
  const { logger, warnings } = collectingLogger();
  const errors: string[] = [];
  logger.error = (message) => {
    errors.push(message);
  };
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    customLogger: logger,
    optimizeDeps: { noDiscovery: true },
    server: { port: 0, preTransformRequests: false, watch: null },
    plugins: [...gwen({ root }), withoutPrebundle()],
  });
  servers.push(server);
  const start = [...warnings];
  /** The warnings of one restart with `version` of `fix-file` and `config`. */
  const restart = async (version: string, config = CONFIG): Promise<string[]> => {
    warnings.length = 0;
    plugin(join(root, "node_modules", "fix-file"), "fix-file", version);
    writeFileSync(join(root, "gwen.config.ts"), config);
    await server.restart();
    return [...warnings];
  };
  return { start, restart, errors };
}

describe("the versions out of range that the game chose", () => {
  it(
    "a build warns of each chosen version out of the range of a kit",
    { timeout: TIMEOUT },
    async () => {
      const root = game({ file: "2.0.0", link: "0.9.0" });

      expect(await buildGame(root, { root })).toEqual({
        warnings: [warning("fix-file", "2.0.0"), warning("fix-link", "0.9.0")],
        built: true,
      });
    },
  );

  it(
    "a build whose list is read elsewhere warns of a chosen version once",
    { timeout: TIMEOUT },
    async () => {
      const root = game({ file: "2.0.0" });

      expect((await buildGame(root, {})).warnings).toEqual([warning("fix-file", "2.0.0")]);
    },
  );

  it(
    "a dev server warns of a chosen version once for each load",
    { timeout: TIMEOUT },
    async () => {
      const { start, restart } = await serveGame(game({ file: "2.0.0" }));

      expect({
        start,
        same: await restart("2.0.0"),
        other: await restart("3.0.0"),
        fits: await restart("1.2.0"),
      }).toEqual({
        start: [warning("fix-file", "2.0.0")],
        same: [warning("fix-file", "2.0.0")],
        other: [warning("fix-file", "3.0.0")],
        fits: [],
      });
    },
  );

  it("a refused restart does not warn of its chosen versions", { timeout: TIMEOUT }, async () => {
    const { restart, errors } = await serveGame(game({ file: "2.0.0" }));
    const refusal = `export default { vite: { plugins: [{ name: "x", configureServer() { throw new Error("late-server"); } }] } };\n`;

    const refused = await restart("3.0.0", refusal);
    expect(errors).toEqual(["late-server", "server restart failed"]);
    expect({ refused, good: await restart("4.0.0") }).toEqual({
      refused: [],
      good: [warning("fix-file", "4.0.0")],
    });
  });

  it("only a game with a chosen version out of range is warned", { timeout: TIMEOUT }, async () => {
    const run = (versions?: Versions) => {
      const root = game(versions);
      return buildGame(root, { root });
    };

    expect({
      none: await run(),
      fits: await run({ file: "1.0.0", link: "1.9.0" }),
      off: await run({ file: "2.0.0" }),
    }).toEqual({
      none: { warnings: [], built: true },
      fits: { warnings: [], built: true },
      off: { warnings: [warning("fix-file", "2.0.0")], built: true },
    });
  });
});
