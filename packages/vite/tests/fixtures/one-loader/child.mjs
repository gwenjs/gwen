/**
 * One job of `one-loader.test.ts` in a Node process of its own: `node --import register.mjs
 * child.mjs <job>`. The last line it prints is the result, as JSON.
 */

import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build, createServer } from "vite";
import { gwen } from "@gwenjs/vite";
import { loadRawGwenConfig } from "@gwenjs/app/resolve";
import { gwenSourceAliases } from "../../../../../vitest.aliases.ts";

const job = JSON.parse(process.argv[2]);
const { root } = job;
const SCENE = "/src/scenes/main.ts";
const external = [/^@gwenjs\//];

/** What a test reads of an error, with its cause. */
function told(error) {
  // Vite can throw a plain object with a `message`.
  if (typeof error !== "object" || error === null) return null;
  const { name, message = String(error), stack } = error;
  return { name, message, stack, code: error.code ?? null, cause: told(error.cause) };
}

/** `run`, as `{ ok, ... }`: an error is a result too. */
async function settle(run) {
  try {
    return { ok: true, ...(await run()) };
  } catch (error) {
    // A build of Vite gathers the errors of its plugins in `errors`.
    return { ok: false, error: told(error.errors?.[0] ?? error) };
  }
}

/** The Vite plugin of the game, when it has one (`probe.mjs`). */
async function probes() {
  const file = join(root, "probe.mjs");
  return existsSync(file) ? [(await import(pathToFileURL(file).href)).default] : [];
}

async function built() {
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [gwen(), ...(await probes())],
    build: { write: false, minify: false, rolldownOptions: { external } },
  });
  const outputs = [result].flat().flatMap((each) => each.output);
  return { code: outputs.map((file) => file.code ?? "").join("\n") };
}

/** A dev server whose restart runs `gwen()` of the same instance, or a new one. */
function server() {
  const options = {
    root,
    logLevel: "silent",
    // A build keeps `@gwenjs/*` external; a dev server resolves them.
    resolve: { alias: gwenSourceAliases() },
    optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", middlewareMode: true, watch: null },
  };
  if (job.restart !== "config-file") {
    return createServer({ ...options, configFile: false, plugins: [gwen()] });
  }
  const configFile = join(root, "vite.config.mjs");
  writeFileSync(
    configFile,
    `import { gwen } from "@gwenjs/vite";\nexport default () => ({ plugins: [gwen()] });\n`,
  );
  return createServer({ ...options, configFile, configLoader: "native" });
}

/** The first page of the dev server, then each step of `job.steps`: files saved, a restart. */
async function served() {
  const dev = await server();
  try {
    await dev.transformRequest(SCENE);
    for (const step of job.steps ?? []) {
      appendFileSync(process.env["LOG"], "STEP\n");
      for (const [file, text] of Object.entries(step)) writeFileSync(join(root, file), text);
      await dev.restart();
      // A refused restart keeps the old server: ask it nothing.
      await dev.transformRequest(SCENE);
    }
  } finally {
    await dev.close();
  }
}

/** Each load of `job.loads`, in one process: its value, or its error. */
async function loaded() {
  const loads = [];
  for (const { fresh } of job.loads) {
    loads.push(
      await settle(async () => ({ config: (await loadRawGwenConfig(root, { fresh })).config })),
    );
  }
  return { loads };
}

const jobs = { build: built, dev: served, load: loaded };
process.stdout.write(`${JSON.stringify(await settle(jobs[job.run]))}\n`);
process.exit(0);
