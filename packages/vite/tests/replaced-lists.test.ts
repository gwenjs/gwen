/**
 * The warning on the lists of the kits that a game replaces, in a real build and a real dev server
 * of a game folder.
 */

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger, type Logger, type LogLevel, type ViteDevServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gwen } from "../src/index.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";
import { KIT_MODULE_IMPORT } from "./kit-module-url.js";

const TIMEOUT = 60_000;
const PAGE =
  '<!doctype html><html><body><script type="module" src="/main.ts"></script></body></html>';

const roots: string[] = [];
const servers: ViteDevServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A game folder with `config` as the body of its `gwen.config.ts`. */
function game(config: string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-replaced-lists-")));
  roots.push(root);
  writeFileSync(join(root, "index.html"), PAGE);
  writeFileSync(join(root, "main.ts"), 'console.log("the game");\n');
  writeConfig(root, config);
  return root;
}

function writeConfig(root: string, config: string): void {
  writeFileSync(join(root, "gwen.config.ts"), `${KIT_MODULE_IMPORT}${config}`);
}

/** `kit-a` brings `low` with `[1, 2, 3]`, the game writes `list`. */
function listed(list: readonly number[]): string {
  return `const low = defineGwenModule({ meta: { name: "low" }, setup() {} });
const kit = defineGwenModule({
  meta: { name: "kit-a" },
  modules: () => ({ low: low({ list: [1, 2, 3] }) }),
  setup() {},
});
export default { modules: [kit(), low({ list: ${JSON.stringify(list)} })] };
`;
}

/** The warning of the list at `path`, with what each kit loses. */
function warning(path: string, ...lost: [kit: string, items: string][]): string {
  return [
    `[gwen-vite] ${path} replaces a list of a kit. A list is replaced, never merged: write there the items you want to keep.`,
    ...lost.map(([kit, items]) => `  "${kit}" loses: ${items}`),
  ].join("\n");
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

/** Builds `root` in memory. Returns the code and the assets of the output. */
async function buildGame(
  root: string,
  options: { root?: string },
  logging: { customLogger?: Logger; logLevel?: LogLevel },
): Promise<string> {
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    ...logging,
    plugins: gwen(options),
    build: { write: false, minify: false, rolldownOptions: { external: [/^@gwenjs\//] } },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((each) => ("output" in each ? each.output : []))
    .map((file) => (file.type === "chunk" ? file.code : String(file.source)))
    .join("\n");
}

/** The warnings of one build of `root`. */
async function warningsOfBuild(root: string, options: { root?: string }): Promise<string[]> {
  const { logger, warnings } = collectingLogger();
  await buildGame(root, options, { customLogger: logger });
  return warnings;
}

describe("the lists of the kits that the game replaces", () => {
  it(
    "each replaced list is one warning with its path, kits and items",
    {
      timeout: TIMEOUT,
    },
    async () => {
      const hundred = Array.from({ length: 100 }, (_, index) => index);
      const root = game(`class Foo {}
const low = defineGwenModule({ meta: { name: "low" }, setup() {} });
const kit = (name, options) =>
  defineGwenModule({ meta: { name }, modules: () => ({ low: low(options) }), setup() {} });
const a = kit("kit-a", {
  list: ${JSON.stringify(hundred)},
  rec: { list: [() => 1, new Foo(), "x", { id: 1 }] },
});
const b = kit("kit-b", { list: [100] });
export default { modules: [a(), b(), low({ list: [], rec: { list: [] } })] };
`);

      expect(await warningsOfBuild(root, { root })).toEqual([
        warning("modules.2.list", ["kit-a", hundred.join(", ")], ["kit-b", "100"]),
        warning("modules.2.rec.list", ["kit-a", '[function], [object Foo], "x", {"id":1}']),
      ]);
    },
  );

  it("a build warns once", { timeout: TIMEOUT }, async () => {
    const root = game(listed([1, 2]));

    expect(await warningsOfBuild(root, { root })).toEqual([
      warning("modules.1.list", ["kit-a", "3"]),
    ]);
  });

  it("a build whose list is read elsewhere warns once", { timeout: TIMEOUT }, async () => {
    const root = game(listed([1, 2]));

    expect(await warningsOfBuild(root, {})).toEqual([warning("modules.1.list", ["kit-a", "3"])]);
  });

  it("a dev server warns once and again after a restart", { timeout: TIMEOUT }, async () => {
    const root = game(listed([1, 2]));
    const { logger, warnings } = collectingLogger();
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
    /** The warnings of one restart with `config`. */
    const restart = async (config: string): Promise<string[]> => {
      warnings.length = 0;
      writeConfig(root, config);
      await server.restart();
      return [...warnings];
    };

    expect({
      start: [...warnings],
      same: await restart(listed([1, 2])),
      other: await restart(listed([1, 3])),
      all: await restart(listed([1, 2, 3])),
    }).toEqual({
      start: [warning("modules.1.list", ["kit-a", "3"])],
      same: [warning("modules.1.list", ["kit-a", "3"])],
      other: [warning("modules.1.list", ["kit-a", "2"])],
      all: [],
    });
  });

  it("a refused restart does not warn of its lists", { timeout: TIMEOUT }, async () => {
    const root = game(listed([1, 2]));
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
    /** The warnings of one restart with `config`. */
    const restart = async (config: string): Promise<string[]> => {
      warnings.length = 0;
      writeConfig(root, config);
      await server.restart();
      return [...warnings];
    };
    const refusal = `vite: { plugins: [{ name: "x", configResolved() { throw new Error("late-resolved"); } }] },`;

    const refused = await restart(
      listed([1, 3]).replace("export default {", `export default { ${refusal}`),
    );
    expect(errors).toEqual(["late-resolved", "server restart failed"]);
    expect({ refused, good: await restart(listed([1])) }).toEqual({
      refused: [],
      good: [warning("modules.1.list", ["kit-a", "2, 3"])],
    });
  });

  it(
    "only a game that loses items is warned and it still builds",
    {
      timeout: TIMEOUT,
    },
    async () => {
      const run = async (list: readonly number[]) => {
        const root = game(listed(list));
        const { logger, warnings } = collectingLogger();
        const output = await buildGame(root, { root }, { customLogger: logger });
        return { warnings, built: output.includes("the game") };
      };

      expect({ keeps: await run([3, 2, 1, 4]), loses: await run([]) }).toEqual({
        keeps: { warnings: [], built: true },
        loses: { warnings: [warning("modules.1.list", ["kit-a", "1, 2, 3"])], built: true },
      });
    },
  );

  it("the logger decides whether the warning is printed", { timeout: TIMEOUT }, async () => {
    const root = game(listed([1, 2]));
    // Vite ignores `logLevel` with a `customLogger`: its own logger prints with `console.warn`.
    const printed = async (logLevel: LogLevel): Promise<string[]> => {
      const lines: string[] = [];
      const spy = vi.spyOn(console, "warn").mockImplementation((line: unknown) => {
        if (String(line).includes("[gwen-vite]")) lines.push(String(line));
      });
      try {
        await buildGame(root, { root }, { logLevel });
      } finally {
        spy.mockRestore();
      }
      return lines;
    };

    expect({ silent: await printed("silent"), warn: await printed("warn") }).toEqual({
      silent: [],
      warn: [warning("modules.1.list", ["kit-a", "3"])],
    });
  });
});
