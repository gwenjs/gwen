/**
 * The steps of one test of `restart-line.test.ts` in a Node process of its own, over real Vite dev
 * servers: `node --import ../one-loader/register.mjs child.mjs <job>`. The last line it prints is
 * what each load said, as JSON.
 */

import { rmSync, utimesSync, appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, createLogger, createServer } from "vite";
import { gwen } from "@gwenjs/vite";
import { gwenSourceAliases } from "../../../../../vitest.aliases.ts";

const job = JSON.parse(process.argv[2]);

// The old side: `@gwenjs/app` reads the version of Node at its first read.
if (job.old) {
  const versions = { ...process.versions, node: "22.18.0" };
  Object.defineProperty(process, "versions", { value: versions });
}

/** The lines of the restart and the errors of Vite since the last load, with their logger. */
let said = [];
let errors = [];
let loggers = 0;

/** A logger of its own for each server, so that a line says which server it went to. */
globalThis.gwenLogger = () => {
  const logger = ++loggers;
  const warn = (text) => {
    if (text.includes("restart `gwen dev`")) said.push({ logger, text });
  };
  return { ...createLogger("silent"), warn, error: (text) => errors.push(text) };
};

const common = (root) => ({
  root,
  // A build keeps `@gwenjs/*` external; a dev server resolves them.
  resolve: { alias: gwenSourceAliases() },
  optimizeDeps: { noDiscovery: true },
  server: { host: "127.0.0.1", middlewareMode: true, watch: null },
});

/** A dev server whose restart runs `gwen()` of the same instance, or a new one. */
function server(root, restart) {
  if (restart !== "config-file") {
    const customLogger = globalThis.gwenLogger();
    return createServer({ ...common(root), configFile: false, plugins: [gwen()], customLogger });
  }
  const configFile = join(root, "vite.config.mjs");
  writeFileSync(
    configFile,
    `import { gwen } from "@gwenjs/vite";
export default () => ({ plugins: [gwen()], customLogger: globalThis.gwenLogger() });
`,
  );
  return createServer({ ...common(root), configFile, configLoader: "native" });
}

let saves = 0;
/** A later time at each save, whatever the grain of the clock of the file system. */
function touch(file) {
  const time = new Date(Date.now() + 1000 * ++saves);
  utimesSync(file, time, time);
}

let dev;
const steps = {
  // As `gwen dev` does, each one runs in the folder of its game.
  async open({ open, restart }) {
    await dev?.close();
    process.chdir(open);
    dev = await server(open, restart);
  },
  async restart() {
    await dev.restart();
  },
  async close() {
    await dev.close();
    dev = undefined;
  },
  async build({ build: root }) {
    process.chdir(root);
    await build({
      ...common(root),
      configFile: false,
      plugins: [gwen()],
      customLogger: globalThis.gwenLogger(),
      build: { write: false, minify: false, rolldownOptions: { external: [/^@gwenjs\//] } },
    });
  },
  save({ save }) {
    for (const file of save) {
      appendFileSync(file, "\n//\n");
      touch(file);
    }
  },
  write({ write }) {
    for (const [file, text] of Object.entries(write)) {
      writeFileSync(file, text);
      touch(file);
    }
  },
  remove({ remove }) {
    for (const file of remove) rmSync(file);
  },
};

/** What each load said, in the order of the steps. */
const seen = [];
try {
  for (const step of job.steps) {
    const kind = Object.keys(step)[0];
    said = [];
    errors = [];
    await steps[kind](step);
    if (["open", "restart", "build"].includes(kind)) {
      seen.push({ said, refused: errors.some((text) => text.includes("restart failed")) });
    }
  }
  await dev?.close();
  process.stdout.write(`${JSON.stringify({ seen })}\n`);
} catch (error) {
  process.stdout.write(`${JSON.stringify({ seen, error: String(error.stack ?? error) })}\n`);
}
process.exit(0);
